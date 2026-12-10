import { collection, doc, query, where, runTransaction, serverTimestamp } from "firebase/firestore";

const n = value => Number(value) || 0;

// Posts one cashbook sale and its inventory movement in a single Firestore transaction.
// The selected product is deducted from current stock using FIFO purchase batches.
export async function postCashbookStockSale({ db, uid, entry, productId }) {
  if (!db || !uid || !productId) throw new Error("Stock sale is missing its database, owner or product reference. Please select the stock item again.");
  const base = `users/${uid}`;
  const productRef = doc(db, `${base}/products`, productId);
  const entryRef = doc(collection(db, `${base}/entries`));
  const moveRef = doc(collection(db, `${base}/stockMovements`));
  const saleJournalRef = doc(collection(db, `${base}/journalEntries`));
  const cogsJournalRef = doc(collection(db, `${base}/journalEntries`));
  const auditRef = doc(collection(db, `${base}/auditLogs`));
  let result;

  await runTransaction(db, async tx => {
    const productSnap = await tx.get(productRef);
    if (!productSnap.exists()) throw new Error("The selected stock item no longer exists.");
    const product = productSnap.data();
    const quantity = n(entry.units);
    const revenue = n(entry.amount);
    const fxToUsd = entry.currency === "USD" ? 1 : n(entry.fxToUsd);
    if (!(quantity > 0)) throw new Error("Enter a quantity greater than zero.");
    if (!(revenue > 0)) throw new Error("Enter a sale amount greater than zero.");
    if (String(product.stockStatus || "On Stock") === "Off Stock") throw new Error("This item is marked Off Stock. Update its stock status before recording a sale.");
    const onHand = n(product.quantityOnHand);
    if (quantity > onHand) throw new Error(`Insufficient stock. Available: ${onHand} ${product.unit || "units"}.`);

    const batchQuery = query(collection(db, `${base}/stockBatches`), where("productId", "==", productId));
    const batchSnap = await tx.get(batchQuery);
    // Rebuild each reference from its stable document ID after spreading stored data.
    // This prevents a legacy/custom "ref" field in a batch document from overwriting
    // the Firestore DocumentReference and causing "Cannot read properties of undefined (reading 'path')".
    const lots = batchSnap.docs.map(d => ({
      ...d.data(),
      id: d.id,
      ref: doc(db, `${base}/stockBatches`, d.id)
    }))
      .filter(b => n(b.quantityRemaining) > 0)
      .sort((a,b) => String(a.date || "").localeCompare(String(b.date || "")));
    let remaining = quantity, cogs = 0;
    const allocations = [];
    for (const lot of lots) {
      if (remaining <= 0) break;
      const used = Math.min(remaining, n(lot.quantityRemaining));
      cogs += used * n(lot.unitCost);
      allocations.push({ batchId: lot.id, quantity: used });
      tx.update(lot.ref, { quantityRemaining: n(lot.quantityRemaining) - used, updatedAt: serverTimestamp() });
      remaining -= used;
    }
    if (remaining > 0) cogs += remaining * n(product.averageCost);

    const unitPrice = revenue / quantity;
    const transactionDate = entry.date || new Date().toISOString().slice(0,10);
    const movement = {
      businessId: product.businessId, productId, productName: product.name,
      type: "sale", quantity: -quantity, unitCost: n(product.averageCost),
      totalCost: cogs, sellingPrice: unitPrice, originalUnitPrice: unitPrice / fxToUsd,
      currency: entry.currency || "USD", fxToUsd, totalRevenue: revenue,
      batchCostOfSales: cogs, batchAllocations: allocations,
      paymentMethod: entry.paymentMethod || "cash", counterparty: entry.counterparty || "",
      date: transactionDate, note: entry.description || "", createdAt: serverTimestamp()
    };
    const cashbookEntry = {
      ...entry, productId, sourceMovementId: moveRef.id, cogs,
      units: quantity, unit: product.unit || entry.unit || "units",
      description: entry.description || `Sale: ${product.name}`,
      date: transactionDate, createdAt: serverTimestamp()
    };
    tx.update(productRef, { quantityOnHand: onHand - quantity, updatedAt: serverTimestamp() });
    tx.set(moveRef, movement);
    tx.set(entryRef, cashbookEntry);
    const credit = entry.paymentMethod === "credit";
    tx.set(saleJournalRef, {
      businessId: product.businessId, date: transactionDate,
      memo: `Cashbook stock sale: ${product.name}${entry.counterparty ? " — " + entry.counterparty : ""}`,
      debitAccount: credit ? "1100" : "1000", creditAccount: "4000",
      amount: revenue, debit: revenue, credit: revenue, currency: "USD",
      originalCurrency: entry.currency || "USD", originalAmount: n(entry.originalAmount),
      fxToUsd, source: "cashbook_inventory_sale", sourceId: moveRef.id,
      status: "posted", createdAt: serverTimestamp(), createdBy: uid
    });
    tx.set(cogsJournalRef, {
      businessId: product.businessId, date: transactionDate,
      memo: `Cost of goods sold: ${product.name}`,
      debitAccount: "5000", creditAccount: "1200",
      amount: cogs, debit: cogs, credit: cogs, currency: "USD",
      originalCurrency: "USD", originalAmount: cogs, fxToUsd: 1,
      source: "cashbook_inventory_cogs", sourceId: moveRef.id,
      status: "posted", createdAt: serverTimestamp(), createdBy: uid
    });
    tx.set(auditRef, {
      action: "cashbook_stock_sale", entity: "stockMovements",
      entityId: moveRef.id, businessId: product.businessId,
      productId, quantity, actorUid: uid, createdAt: serverTimestamp()
    });
    result = {
      entry: { ...cashbookEntry, id: entryRef.id },
      product: { id: productSnap.id, ...product, quantityOnHand: onHand - quantity }
    };
  });
  return result;
}

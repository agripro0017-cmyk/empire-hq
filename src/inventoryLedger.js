import { collection, doc, query, where, getDocs, runTransaction, serverTimestamp } from "firebase/firestore";

const n = value => Number(value) || 0;
const requireRef = (ref, label) => {
  if (!ref || typeof ref.path !== "string" || !ref.path) {
    throw new Error("Inventory sale could not create the Firestore reference for " + label + ". Please refresh and select the stock item again.");
  }
  return ref;
};

// Posts a cashbook sale and its inventory movement atomically.
// All Firestore references are constructed from explicit document paths and
// validated before they are passed to a transaction write.
export async function postCashbookStockSale({ db, uid, entry, productId }) {
  if (!db || !uid || !productId) {
    throw new Error("Stock sale is missing its database, owner or product reference. Please select the stock item again.");
  }

  const base = `users/${uid}`;
  const productRef = requireRef(doc(db, `${base}/products/${productId}`), "the selected stock item");
  const entryRef = requireRef(doc(db, `${base}/entries/${crypto.randomUUID()}`), "the cashbook entry");
  const moveRef = requireRef(doc(db, `${base}/stockMovements/${crypto.randomUUID()}`), "the stock movement");
  const saleJournalRef = requireRef(doc(db, `${base}/journalEntries/${crypto.randomUUID()}`), "the sales journal");
  const cogsJournalRef = requireRef(doc(db, `${base}/journalEntries/${crypto.randomUUID()}`), "the cost journal");
  const auditRef = requireRef(doc(db, `${base}/auditLogs/${crypto.randomUUID()}`), "the audit record");
  // The Web SDK Transaction.get() accepts document references, not Query objects.
  // Discover candidate batch IDs before the transaction, then read every batch
  // document inside the transaction so quantities/costs are transactionally fresh.
  let batchRefs;
  try {
    const batchList = await getDocs(query(
      collection(db, `${base}/stockBatches`),
      where("productId", "==", productId)
    ));
    batchRefs = batchList.docs.map(snapshot =>
      requireRef(doc(db, `${base}/stockBatches/${snapshot.id}`), "purchase batch " + snapshot.id)
    );
  } catch (error) {
    throw new Error("Stock sale failed while finding purchase batches: " + (error?.message || String(error)));
  }
  let result;
  let stage = "starting the stock sale";

  try {
    await runTransaction(db, async tx => {
      stage = "reading the selected stock item";
      const productSnap = await tx.get(productRef);
      if (!productSnap.exists()) throw new Error("The selected stock item no longer exists.");
      const product = productSnap.data();
      const quantity = n(entry.units);
      const revenue = n(entry.amount);
      const fxToUsd = entry.currency === "USD" ? 1 : n(entry.fxToUsd);

      if (!(quantity > 0)) throw new Error("Enter a quantity greater than zero.");
      if (!(revenue > 0)) throw new Error("Enter a sale amount greater than zero.");
      if (String(product.stockStatus || "On Stock") === "Off Stock") {
        throw new Error("This item is marked Off Stock. Update its stock status before recording a sale.");
      }
      const onHand = n(product.quantityOnHand);
      if (quantity > onHand) throw new Error(`Insufficient stock. Available: ${onHand} ${product.unit || "units"}.`);

      stage = "reading purchase batches";
      const batchSnaps = await Promise.all(batchRefs.map(ref => tx.get(ref)));
      const lots = batchSnaps
        .filter(snapshot => snapshot.exists())
        .map(snapshot => ({
          ...snapshot.data(),
          id: snapshot.id,
          ref: requireRef(batchRefs.find(ref => ref.id === snapshot.id), "purchase batch " + snapshot.id)
        }))
        .filter(batch => n(batch.quantityRemaining) > 0)
        .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));

      let remaining = quantity;
      let cogs = 0;
      const allocations = [];
      const batchUpdates = [];
      for (const lot of lots) {
        if (remaining <= 0) break;
        const used = Math.min(remaining, n(lot.quantityRemaining));
        if (used <= 0) continue;
        cogs += used * n(lot.unitCost);
        allocations.push({ batchId: lot.id, quantity: used });
        batchUpdates.push({
          ref: requireRef(lot.ref, "purchase batch " + lot.id),
          quantityRemaining: Math.max(0, n(lot.quantityRemaining) - used)
        });
        remaining -= used;
      }
      // Legacy stock not represented by batches is costed at the product average.
      if (remaining > 0) cogs += remaining * n(product.averageCost);

      const transactionDate = entry.date || new Date().toISOString().slice(0, 10);
      const unitPrice = revenue / quantity;
      const movement = {
        businessId: product.businessId,
        productId,
        productName: product.name,
        type: "sale",
        quantity: -quantity,
        unitCost: n(product.averageCost),
        totalCost: cogs,
        sellingPrice: unitPrice,
        originalUnitPrice: unitPrice / (fxToUsd || 1),
        currency: entry.currency || "USD",
        fxToUsd: fxToUsd || 1,
        totalRevenue: revenue,
        batchCostOfSales: cogs,
        batchAllocations: allocations,
        paymentMethod: entry.paymentMethod || "cash",
        counterparty: entry.counterparty || "",
        date: transactionDate,
        note: entry.description || "",
        createdAt: serverTimestamp()
      };
      const cashbookEntry = {
        ...entry,
        productId,
        sourceMovementId: moveRef.id,
        cogs,
        units: quantity,
        unit: product.unit || entry.unit || "units",
        description: entry.description || `Sale: ${product.name}`,
        date: transactionDate,
        createdAt: serverTimestamp()
      };

      // No transaction reads occur after this point.
      stage = "updating purchase-batch balances";
      for (const update of batchUpdates) {
        tx.update(update.ref, {
          quantityRemaining: update.quantityRemaining,
          updatedAt: serverTimestamp()
        });
      }

      stage = "updating current stock";
      tx.update(productRef, {
        quantityOnHand: onHand - quantity,
        updatedAt: serverTimestamp()
      });

      stage = "saving the sale and accounting records";
      tx.set(moveRef, movement);
      tx.set(entryRef, cashbookEntry);
      const credit = entry.paymentMethod === "credit";
      tx.set(saleJournalRef, {
        businessId: product.businessId,
        date: transactionDate,
        memo: `Cashbook stock sale: ${product.name}${entry.counterparty ? " — " + entry.counterparty : ""}`,
        debitAccount: credit ? "1100" : "1000",
        creditAccount: "4000",
        amount: revenue,
        debit: revenue,
        credit: revenue,
        currency: "USD",
        originalCurrency: entry.currency || "USD",
        originalAmount: n(entry.originalAmount),
        fxToUsd: fxToUsd || 1,
        source: "cashbook_inventory_sale",
        sourceId: moveRef.id,
        status: "posted",
        createdAt: serverTimestamp(),
        createdBy: uid
      });
      tx.set(cogsJournalRef, {
        businessId: product.businessId,
        date: transactionDate,
        memo: `Cost of goods sold: ${product.name}`,
        debitAccount: "5000",
        creditAccount: "1200",
        amount: cogs,
        debit: cogs,
        credit: cogs,
        currency: "USD",
        originalCurrency: "USD",
        originalAmount: cogs,
        fxToUsd: 1,
        source: "cashbook_inventory_cogs",
        sourceId: moveRef.id,
        status: "posted",
        createdAt: serverTimestamp(),
        createdBy: uid
      });
      tx.set(auditRef, {
        action: "cashbook_stock_sale",
        entity: "stockMovements",
        entityId: moveRef.id,
        businessId: product.businessId,
        productId,
        quantity,
        actorUid: uid,
        createdAt: serverTimestamp()
      });

      result = {
        entry: { ...cashbookEntry, id: entryRef.id },
        product: { id: productSnap.id, ...product, quantityOnHand: onHand - quantity }
      };
    });
  } catch (error) {
    const detail = error?.message || String(error);
    throw new Error(`Stock sale failed while ${stage}: ${detail}`);
  }

  if (!result) throw new Error("Stock sale transaction completed without returning its saved records. Refresh the workspace before trying again.");
  return result;
}

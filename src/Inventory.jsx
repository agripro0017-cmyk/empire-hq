import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, getDocs, query, orderBy, where, runTransaction, setDoc, serverTimestamp, updateDoc, addDoc, deleteDoc, writeBatch } from "firebase/firestore";

const n = v => Number(v) || 0;
const usd = v => new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n(v));

export default function Inventory({ user, db, businesses, onDataChanged }) {
  const [products,setProducts]=useState([]);
  const [moves,setMoves]=useState([]); const [batches,setBatches]=useState([]);
  const [businessId,setBusinessId]=useState("all");
  const [activeView,setActiveView]=useState("stock");
  const [showArchived,setShowArchived]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [showProduct,setShowProduct]=useState(false);
  const [editingProduct,setEditingProduct]=useState(null);
  const [editingBatch,setEditingBatch]=useState(null);
  const [batchPriceForm,setBatchPriceForm]=useState({totalCost:"",sellingPrice:""});
  const [showMovement,setShowMovement]=useState(false);
  const [mode,setMode]=useState("purchase");
  const [productForm,setProductForm]=useState({businessId:"",name:"",sku:"",unit:"units",reorderLevel:"",averageCost:"",sellingPrice:"",quantityOnHand:"",stockStatus:"On Stock"});
  const [movement,setMovement]=useState({productId:"",quantity:"",unitCost:"",unitPrice:"",batchSellingPrice:"",note:"",paymentMethod:"cash",counterparty:"",currency:"USD",fxToUsd:"1"});
  const base = `users/${user.uid}`;

  async function refresh(){
    const [p,m,b]=await Promise.all([
      getDocs(query(collection(db,`${base}/products`),orderBy("name"))),
      getDocs(query(collection(db,`${base}/stockMovements`),orderBy("date","desc"))),
      getDocs(collection(db,`${base}/stockBatches`))
    ]);
    const productRows=p.docs.map(d=>({id:d.id,...d.data()}));
    const movementRows=m.docs.map(d=>({id:d.id,...d.data()}));
    const existingBatches=b.docs.map(d=>({id:d.id,...d.data()}));
    const knownBatchIds=new Set(existingBatches.map(x=>x.id));
    const byProduct=new Map();
    movementRows.slice().sort((a,b)=>String(a.date||"").localeCompare(String(b.date||""))||((a.createdAt?.seconds||0)-(b.createdAt?.seconds||0))).forEach(move=>{
      if(!byProduct.has(move.productId))byProduct.set(move.productId,[]);
      const lots=byProduct.get(move.productId);
      if(["purchase","opening_stock"].includes(move.type))lots.push({move,remaining:n(move.quantity)});
      else if(["sale","wastage_damage","stocktake_adjustment","manual_stock_adjustment"].includes(move.type)){let delta=n(move.quantity);if(delta<0){let take=-delta;for(const lot of lots){if(take<=0)break;const used=Math.min(take,lot.remaining);lot.remaining-=used;take-=used;}}else if(delta>0)lots.push({move,remaining:delta});}
    });
    const migrated=[];
    for(const [productId,lots] of byProduct.entries()){
      const product=productRows.find(x=>x.id===productId);
      for(const lot of lots){
        const move=lot.move;
        if(knownBatchIds.has(move.id)||move.batchId||!["purchase","opening_stock"].includes(move.type))continue;
        const migratedSell=n(move.sellingPrice)||n(product?.sellingPrice)||0;const batch={businessId:move.businessId||product?.businessId||"",productId,productName:move.productName||product?.name||"Stock item",quantityPurchased:Math.max(0,n(move.quantity)),quantityRemaining:Math.max(0,lot.remaining),unitCost:n(move.unitCost)||n(product?.averageCost),sellingPrice:migratedSell,totalCost:n(move.totalCost)||Math.max(0,n(move.quantity))*n(move.unitCost),date:move.date||"",counterparty:move.counterparty||"",note:move.note||"Migrated from existing stock history",legacyMigrated:true,recordedAt:Date.now(),createdAt:serverTimestamp()};
        await setDoc(doc(db,"users/"+user.uid+"/stockBatches/"+move.id),batch);
        migrated.push({id:move.id,...batch});knownBatchIds.add(move.id);
      }
    }
    setProducts(productRows);setMoves(movementRows);setBatches([...existingBatches,...migrated]);
  }
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[user.uid]);
  const visible=products.filter(p=>(showArchived||p.active!==false)&&(businessId==="all"||p.businessId===businessId)); const batchStats=p=>{const bs=batches.filter(x=>x.productId===p.id&&n(x.quantityRemaining)>0).sort((a,b)=>String(a.date||"").localeCompare(String(b.date||"")));let qtyLeft=Math.max(0,n(p.quantityOnHand)),retail=0,cost=0,costComplete=true;for(const batch of bs){if(qtyLeft<=0)break;const used=Math.min(qtyLeft,n(batch.quantityRemaining));retail+=used*n(batch.sellingPrice);cost+=used*n(batch.unitCost);if(!(n(batch.unitCost)>0))costComplete=false;qtyLeft-=used;}retail+=qtyLeft*n(p.sellingPrice);cost+=qtyLeft*n(p.averageCost);if(qtyLeft>0&&!(n(p.averageCost)>0))costComplete=false;return {retail,cost,potentialProfit:costComplete?retail-cost:null,costComplete,batches:bs.length};};
  const visibleMoves=moves.filter(m=>businessId==="all"||m.businessId===businessId);
  const totalValue=visible.every(p=>batchStats(p).costComplete)?visible.reduce((s,p)=>s+batchStats(p).cost,0):null;
  const productStats=p=>{const history=moves.filter(m=>m.productId===p.id),sales=history.filter(m=>m.type==="sale");const bought=history.filter(m=>["purchase","historical_purchase"].includes(m.type)).reduce((s,m)=>s+n(m.quantity),0);const sold=sales.reduce((s,m)=>s+Math.abs(n(m.quantity)),0);const revenue=sales.reduce((s,m)=>s+n(m.totalRevenue),0);const cogs=sales.reduce((s,m)=>s+(n(m.totalCost)||n(m.batchCostOfSales)),0);const complete=sales.every(m=>(n(m.totalCost)||n(m.batchCostOfSales))>0);return {bought,sold,revenue,cogs,profit:complete?revenue-cogs:null};};
  const low=visible.filter(p=>n(p.quantityOnHand)<=n(p.reorderLevel));
  const fmtDate=v=>v?.toDate?v.toDate().toLocaleDateString():v||"—";

  async function addProduct(e){
    e.preventDefault();setBusy(true);setError("");setMessage("");
    try{
      const business=productForm.businessId||(businessId==="all"?"":businessId);
      if(!business)throw new Error("Choose a business before saving this stock item.");
      if(editingProduct){
        const newQty=n(productForm.quantityOnHand),oldQty=n(editingProduct.quantityOnHand),difference=newQty-oldQty;
        if(newQty<0)throw new Error("Stock on hand cannot be negative.");
        await runTransaction(db,async tx=>{
          const productRef=doc(db,`${base}/products`,editingProduct.id);
          tx.update(productRef,{businessId:business,name:productForm.name.trim(),sku:productForm.sku.trim(),unit:productForm.unit.trim()||"units",reorderLevel:n(productForm.reorderLevel),averageCost:n(productForm.averageCost),sellingPrice:n(productForm.sellingPrice),stockStatus:productForm.stockStatus||'On Stock',quantityOnHand:newQty,updatedAt:serverTimestamp()});
          if(Math.abs(difference)>0.000001){const moveRef=doc(collection(db,`${base}/stockMovements`));tx.set(moveRef,{businessId:business,productId:editingProduct.id,productName:productForm.name.trim(),type:"manual_stock_adjustment",quantity:difference,unitCost:n(productForm.averageCost),totalCost:Math.abs(difference)*n(productForm.averageCost),date:new Date().toISOString().slice(0,10),note:"Stock on hand edited from inventory register",createdAt:serverTimestamp()});}
        });
        await addDoc(collection(db,`${base}/auditLogs`),{action:"stock_item_update",entity:"products",entityId:editingProduct.id,businessId:business,actorUid:user.uid,createdAt:serverTimestamp()});
        setMessage("Stock item updated. Existing purchase and sale history has been preserved.");
      }else{
        const openingQty=n(productForm.quantityOnHand),openingCost=n(productForm.averageCost),openingPrice=n(productForm.sellingPrice);
        if(openingQty<0)throw new Error("Opening quantity cannot be negative.");
        await runTransaction(db,async tx=>{
          const ref=doc(collection(db,`${base}/products`)),auditRef=doc(collection(db,`${base}/auditLogs`));
          tx.set(ref,{businessId:business,name:productForm.name.trim(),sku:productForm.sku.trim(),unit:productForm.unit.trim()||"units",reorderLevel:n(productForm.reorderLevel),quantityOnHand:openingQty,averageCost:openingCost,sellingPrice:openingPrice,stockStatus:productForm.stockStatus||"On Stock",active:true,createdAt:serverTimestamp()});
          if(openingQty>0){const batchRef=doc(collection(db,`${base}/stockBatches`)),moveRef=doc(collection(db,`${base}/stockMovements`));tx.set(batchRef,{businessId:business,productId:ref.id,productName:productForm.name.trim(),quantityPurchased:openingQty,quantityRemaining:openingQty,unitCost:openingCost,sellingPrice:openingPrice,totalCost:openingQty*openingCost,expectedRetailValue:openingQty*openingPrice,date:new Date().toISOString().slice(0,10),note:"Opening stock entered in register",createdAt:serverTimestamp()});tx.set(moveRef,{businessId:business,productId:ref.id,productName:productForm.name.trim(),type:"opening_stock",quantity:openingQty,unitCost:openingCost,sellingPrice:openingPrice,totalCost:openingQty*openingCost,batchId:batchRef.id,date:new Date().toISOString().slice(0,10),note:"Opening stock entered in register",createdAt:serverTimestamp()});}
          tx.set(auditRef,{action:"stock_item_create",entity:"products",entityId:ref.id,businessId:business,actorUid:user.uid,createdAt:serverTimestamp()});
        });
        setMessage(openingQty>0?"Stock item created with opening stock and its own selling value.":"Stock item created. Add stock whenever you receive a purchase.");
      }
      setProductForm({businessId:"",name:"",sku:"",unit:"units",reorderLevel:"",averageCost:"",sellingPrice:"",quantityOnHand:""});setEditingProduct(null);setShowProduct(false);await refresh();await onDataChanged?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  function editProduct(p){setEditingProduct(p);setProductForm({businessId:p.businessId||"",name:p.name||"",sku:p.sku||"",unit:p.unit||"units",reorderLevel:String(p.reorderLevel??""),averageCost:String(p.averageCost??""),sellingPrice:String(p.sellingPrice??""),quantityOnHand:String(p.quantityOnHand??0),stockStatus:p.stockStatus||"On Stock"});setShowProduct(true);}
  async function saveCell(p,field,value){
    const numeric=["quantityOnHand","averageCost","sellingPrice","reorderLevel"].includes(field);
    const clean=numeric?n(value):String(value).trim();
    if(numeric&&clean<0){setError("Values cannot be negative.");return;}
    setBusy(true);setError("");setMessage("");
    try{
      if(field==="quantityOnHand"){
        const difference=clean-n(p.quantityOnHand);
        if(Math.abs(difference)>0.000001){
          await runTransaction(db,async tx=>{
            const productRef=doc(db,`${base}/products`,p.id),moveRef=doc(collection(db,`${base}/stockMovements`));
            tx.update(productRef,{quantityOnHand:clean,updatedAt:serverTimestamp()});
            tx.set(moveRef,{businessId:p.businessId,productId:p.id,productName:p.name,type:"manual_stock_adjustment",quantity:difference,unitCost:n(p.averageCost),totalCost:Math.abs(difference)*n(p.averageCost),date:new Date().toISOString().slice(0,10),note:"Stock on hand edited in register",createdAt:serverTimestamp()});
          });
        }
      }else{
        await updateDoc(doc(db,`${base}/products`,p.id),{[field]:clean,updatedAt:serverTimestamp()});
      }
      await addDoc(collection(db,`${base}/auditLogs`),{action:"inventory_inline_edit",entity:"products",entityId:p.id,field,businessId:p.businessId,actorUid:user.uid,createdAt:serverTimestamp()});
      await refresh();await onDataChanged?.();setMessage("Inventory field saved.");
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }

  function openBatchPriceEditor(batch){setEditingBatch(batch);setBatchPriceForm({totalCost:String(n(batch.totalCost)),sellingPrice:String(n(batch.sellingPrice))});setError("");setMessage("");}
  async function saveBatchPriceEditor(e){
    e.preventDefault();if(!editingBatch)return;
    const total=n(batchPriceForm.totalCost),sell=n(batchPriceForm.sellingPrice);
    if(total<0||sell<0){setError("Purchase cost and selling price cannot be negative.");return;}
    setBusy(true);setError("");
    try{
      const ok=await saveBatchCell(editingBatch,"totalCost",total);
      if(ok===false)throw new Error("Purchase cost could not be saved.");
      const latest={...editingBatch,totalCost:total,unitCost:n(editingBatch.quantityPurchased)>0?total/n(editingBatch.quantityPurchased):0};
      const sellOk=await saveBatchCell(latest,"sellingPrice",sell);
      if(sellOk===false)throw new Error("Selling price could not be saved.");
      setEditingBatch(null);setMessage("Purchase cost and selling price saved. Profit figures have been recalculated.");
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }

  async function saveBatchCell(batch,field,value){
    const numeric=["quantityRemaining","quantityPurchased","totalCost","unitCost","sellingPrice"].includes(field);
    const clean=numeric?n(value):String(value);
    if(numeric&&clean<0){setError("Values cannot be negative.");return;}
    if(field==="quantityPurchased"&&clean<=0){setError("Quantity purchased must be greater than zero.");return;}
    setBusy(true);setError("");setMessage("");
    try{
      const linkedMove=moves.find(m=>m.batchId===batch.id)||moves.find(m=>m.id===batch.id);
      await runTransaction(db,async tx=>{
        const batchRef=doc(db,"users/"+user.uid+"/stockBatches/"+batch.id);
        const productRef=doc(db,"users/"+user.uid+"/products/"+batch.productId);
        const bs=await tx.get(batchRef);const ps=await tx.get(productRef);
        if(!bs.exists()||!ps.exists())throw new Error("The stock batch or linked item no longer exists.");
        const old=bs.data(),product=ps.data();
        let next={[field]:clean};
        let purchased=n(old.quantityPurchased),remaining=n(old.quantityRemaining),unitCost=n(old.unitCost),totalCost=n(old.totalCost);
        if(field==="quantityPurchased"){
          const alreadyUsed=Math.max(0,n(old.quantityPurchased)-n(old.quantityRemaining));
          purchased=clean;remaining=purchased-alreadyUsed;
          if(remaining< -0.000001)throw new Error("Purchased quantity cannot be lower than the quantity already sold or adjusted.");
          remaining=Math.max(0,remaining);next.quantityRemaining=remaining;
          unitCost=purchased>0?totalCost/purchased:0;next.unitCost=unitCost;
        }
        if(field==="totalCost"){totalCost=clean;unitCost=purchased>0?totalCost/purchased:0;next.unitCost=unitCost;}
        if(field==="unitCost"){unitCost=clean;totalCost=purchased*unitCost;next.totalCost=totalCost;}
        if(field==="quantityRemaining"){
          if(clean>purchased)throw new Error("Remaining quantity cannot exceed the quantity originally purchased.");
          remaining=clean;
        }
        const qtyDelta=remaining-n(old.quantityRemaining);
        const valueDelta=remaining*unitCost-n(old.quantityRemaining)*n(old.unitCost);
        if(Math.abs(qtyDelta)>0.000001||Math.abs(valueDelta)>0.000001){
          const newOnHand=n(product.quantityOnHand)+qtyDelta;
          if(newOnHand< -0.000001)throw new Error("This edit would make total stock negative.");
          const average=newOnHand>0?Math.max(0,(n(product.quantityOnHand)*n(product.averageCost)+valueDelta)/newOnHand):unitCost;
          tx.update(productRef,{quantityOnHand:Math.max(0,newOnHand),averageCost:average,updatedAt:serverTimestamp()});
        }
        if(field==="sellingPrice")tx.update(productRef,{sellingPrice:clean,updatedAt:serverTimestamp()});
        tx.update(batchRef,{...next,updatedAt:serverTimestamp()});
        if(linkedMove){
          const moveRef=doc(db,`${base}/stockMovements`,linkedMove.id);
          const update={updatedAt:serverTimestamp()};
          if(["quantityPurchased","totalCost","unitCost"].includes(field)){update.quantity=purchased;update.unitCost=unitCost;update.totalCost=totalCost;}
          if(field==="sellingPrice")update.sellingPrice=clean;
          if(field==="date")update.date=clean;
          if(field==="counterparty")update.counterparty=clean;
          if(field==="note")update.note=clean;
          tx.update(moveRef,update);
        }
      });
      await addDoc(collection(db,"users/"+user.uid+"/auditLogs"),{action:"inventory_batch_edit",entity:"stockBatches",entityId:batch.id,field,businessId:batch.businessId,actorUid:user.uid,createdAt:serverTimestamp()});
      await refresh();await onDataChanged?.();setMessage("Purchase register updated and stock quantities recalculated.");return true;
    }catch(e){setError(e.message);return false;}finally{setBusy(false);}
  }

  async function archiveProduct(p){if(n(p.quantityOnHand)!==0){setError("This item still has stock. Set stock on hand to zero before archiving.");return;}if(!window.confirm(`Archive ${p.name}? Its transaction history will be kept.`))return;setBusy(true);setError("");try{await updateDoc(doc(db,`${base}/products`,p.id),{active:false,archivedAt:serverTimestamp(),updatedAt:serverTimestamp()});await addDoc(collection(db,`${base}/auditLogs`),{action:"stock_item_archive",entity:"products",entityId:p.id,businessId:p.businessId,actorUid:user.uid,createdAt:serverTimestamp()});await refresh();await onDataChanged?.();setMessage("Item archived. Its stock movement history has been retained.");}catch(e){setError(e.message);}finally{setBusy(false);}}

  async function deleteProduct(p){
    const history=moves.filter(m=>m.productId===p.id),relatedEntries=await getDocs(query(collection(db,`${base}/entries`),where("productId","==",p.id))),relatedJournals=await getDocs(query(collection(db,`${base}/journalEntries`),where("source","in",["inventory_purchase","inventory_sale","inventory_cogs","inventory_writeoff","inventory_stocktake_shortage","inventory_stocktake_surplus"]))),relatedBatches=batches.filter(b=>b.productId===p.id);
    if(!window.confirm("Permanently delete "+p.name+" AND its "+history.length+" stock movements, "+relatedBatches.length+" purchase batches, linked cashbook entries and linked inventory journals? This removes its inventory accounting history. This cannot be undone."))return;
    setBusy(true);setError("");setMessage("");
    try{
      const linkedMoveIds=new Set(history.map(m=>m.id));
      const linkedJournalDocs=relatedJournals.docs.filter(d=>linkedMoveIds.has(d.data().sourceId));
      const linkedEntryDocs=relatedEntries.docs;
      const docs=[...history.map(m=>doc(db,`${base}/stockMovements`,m.id)),...relatedBatches.map(b=>doc(db,`${base}/stockBatches`,b.id)),...linkedJournalDocs.map(d=>d.ref),...linkedEntryDocs.map(d=>d.ref),doc(db,`${base}/products`,p.id)];
      for(let i=0;i<docs.length;i+=400){const batch=writeBatch(db);docs.slice(i,i+400).forEach(ref=>batch.delete(ref));await batch.commit();}
      await addDoc(collection(db,`${base}/auditLogs`),{action:"stock_item_cascade_delete",entity:"products",entityId:p.id,businessId:p.businessId,deletedMovementIds:history.map(m=>m.id),deletedBatchIds:relatedBatches.map(b=>b.id),deletedJournalCount:linkedJournalDocs.length,deletedCashbookCount:linkedEntryDocs.length,actorUid:user.uid,createdAt:serverTimestamp()});
      await refresh();await onDataChanged?.();setMessage("Stock item and its linked inventory records were deleted.");
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }

  async function deleteMovement(m){
    const product=products.find(p=>p.id===m.productId);if(!product){setError("The linked stock item was not found.");return;}
    if(!window.confirm("Delete this "+m.type+" movement for "+m.productName+"? Its linked inventory journal and cashbook entry will also be removed where they are linked."))return;
    setBusy(true);setError("");setMessage("");
    try{
      const movementRef=doc(db,`${base}/stockMovements`,m.id),productRef=doc(db,`${base}/products`,m.productId);
      const [entrySnap,productEntrySnap,journalSnap]=await Promise.all([getDocs(query(collection(db,`${base}/entries`),where("sourceMovementId","==",m.id))),getDocs(query(collection(db,`${base}/entries`),where("productId","==",m.productId))),getDocs(query(collection(db,`${base}/journalEntries`),where("sourceId","==",m.id)))]);
      const expectedEntryType=m.type==="sale"?"sale":["purchase","opening_stock"].includes(m.type)?"stock":["wastage_damage","stocktake_adjustment"].includes(m.type)?"adjustment":"";
      const expectedEntryAmount=m.type==="sale"?n(m.totalRevenue):n(m.totalCost);
      const legacyEntry=productEntrySnap.docs.find(d=>!d.data().sourceMovementId&&expectedEntryType&&d.data().type===expectedEntryType&&String(d.data().date||"")===String(m.date||"")&&Math.abs(n(d.data().amount)-expectedEntryAmount)<0.02);
      const linkedEntryDocs=[...entrySnap.docs];if(legacyEntry&&!linkedEntryDocs.some(d=>d.id===legacyEntry.id))linkedEntryDocs.push(legacyEntry);
      const linkedBatches=batches.filter(b=>b.id===m.batchId||b.id===m.id||b.movementId===m.id);
      await runTransaction(db,async tx=>{
        const ps=await tx.get(productRef);if(!ps.exists())throw new Error("Stock item no longer exists.");const current=ps.data();let quantity=n(current.quantityOnHand);
        if(m.type==="sale"){
          if(Array.isArray(m.batchAllocations)&&m.batchAllocations.length){
            const allocationRefs=m.batchAllocations.map(a=>doc(db,`${base}/stockBatches`,a.batchId));const allocationSnaps=await Promise.all(allocationRefs.map(ref=>tx.get(ref)));allocationSnaps.forEach((snap,i)=>{if(snap.exists())tx.update(allocationRefs[i],{quantityRemaining:n(snap.data().quantityRemaining)+n(m.batchAllocations[i].quantity),updatedAt:serverTimestamp()});});
          }else{
            const restoredQty=Math.abs(n(m.quantity)),restoredBatch=doc(collection(db,`${base}/stockBatches`));
            tx.set(restoredBatch,{businessId:m.businessId||current.businessId,productId:m.productId,productName:m.productName,quantityPurchased:restoredQty,quantityRemaining:restoredQty,unitCost:n(m.unitCost),sellingPrice:n(m.sellingPrice),totalCost:restoredQty*n(m.unitCost),date:m.date||new Date().toISOString().slice(0,10),note:"Legacy sale quantity restored after deletion; original batch allocation was unavailable",legacyRestored:true,createdAt:serverTimestamp()});
          }
          quantity+=Math.abs(n(m.quantity));
        }else if(["purchase","opening_stock"].includes(m.type)){
          const batch=linkedBatches[0];if(batch&&n(batch.quantityRemaining)<n(batch.quantityPurchased)-0.000001)throw new Error("Some of this purchase has already been sold or adjusted. Reverse those later movements first.");
          quantity-=n(m.quantity);if(quantity< -0.000001)throw new Error("Deleting this purchase would make stock negative.");
          if(batch)tx.delete(doc(db,`${base}/stockBatches`,batch.id));
        }else if(["wastage_damage","stocktake_adjustment","manual_stock_adjustment"].includes(m.type)){quantity-=n(m.quantity);if(quantity< -0.000001)throw new Error("This adjustment cannot be reversed without making stock negative.");}
        else throw new Error("This movement type is not supported for deletion.");
        tx.update(productRef,{quantityOnHand:Math.max(0,quantity),updatedAt:serverTimestamp()});tx.delete(movementRef);
        linkedEntryDocs.forEach(d=>tx.delete(d.ref));journalSnap.docs.forEach(d=>tx.delete(d.ref));
      });
      await addDoc(collection(db,`${base}/auditLogs`),{action:"stock_movement_delete",entity:"stockMovements",entityId:m.id,businessId:m.businessId,deletedEntryIds:linkedEntryDocs.map(d=>d.id),deletedJournalIds:journalSnap.docs.map(d=>d.id),actorUid:user.uid,createdAt:serverTimestamp()});
      await refresh();await onDataChanged?.();setMessage("Stock movement and linked records deleted.");
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function saveMovement(e){
    e.preventDefault();setBusy(true);setError("");setMessage("");
    try{
      const qty=n(movement.quantity),currency=movement.currency||"USD",fxToUsd=currency==="USD"?1:n(movement.fxToUsd);
      if(["purchase","historical_purchase","sale"].includes(mode)&&(!Number.isFinite(fxToUsd)||fxToUsd<=0))throw new Error("Enter a positive USD exchange rate for this currency.");
      if(!movement.productId||(mode==="stocktake"?qty<0:qty<=0))throw new Error(mode==="stocktake"?"Choose an item and enter a physical count of zero or more.":"Choose an item and enter a quantity greater than zero.");
      if(["purchase","sale"].includes(mode)&&movement.paymentMethod==="credit"&&!String(movement.counterparty||"").trim())throw new Error(mode==="purchase"?"Enter the supplier for a credit purchase.":"Enter the customer for a credit sale.");
      const productRef=doc(db,`${base}/products/${movement.productId}`);
      const moveRef=doc(collection(db,`${base}/stockMovements`));
      const entryRef=doc(collection(db,`${base}/entries`));
      const purchaseJournalRef=doc(collection(db,`${base}/journalEntries`));
      const saleJournalRef=doc(collection(db,`${base}/journalEntries`));
      const cogsJournalRef=doc(collection(db,`${base}/journalEntries`));
      const auditRef=doc(collection(db,`${base}/auditLogs`));
      await runTransaction(db,async tx=>{
        const snap=await tx.get(productRef);
        if(!snap.exists())throw new Error("This stock item no longer exists.");
        const p=snap.data();
        if(mode==="historical_purchase"){
          const totalPurchaseCost=n(movement.totalCost),originalUnitCost=totalPurchaseCost/qty,unitCost=originalUnitCost*fxToUsd;
          if(totalPurchaseCost<=0)throw new Error("Enter the actual historical purchase amount.");
          const purchaseDate=movement.date||new Date().toISOString().slice(0,10);
          const batchRef=doc(collection(db,`${base}/stockBatches`));
          const sellingPrice=n(movement.batchSellingPrice||p.sellingPrice)*fxToUsd;
          tx.set(batchRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,quantityPurchased:qty,quantityRemaining:0,unitCost,sellingPrice,totalCost:qty*unitCost,expectedRetailValue:qty*sellingPrice,date:purchaseDate,counterparty:movement.counterparty||"",note:(movement.note||"")+" [Historical purchase — excluded from current stock]",currency,legacyHistorical:true,createdAt:serverTimestamp()});
          tx.set(moveRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,type:"historical_purchase",quantity:qty,unitCost,totalCost:qty*unitCost,sellingPrice,date:purchaseDate,counterparty:movement.counterparty||"",currency,fxToUsd,note:movement.note||"Historical purchase; no stock added",createdAt:serverTimestamp()});
        }else if(mode==="purchase"){
          const totalPurchaseCost=n(movement.totalCost),originalUnitCost=totalPurchaseCost/qty,unitCost=originalUnitCost*fxToUsd;
          if(totalPurchaseCost<=0)throw new Error("Enter the total amount paid for this purchase.");
          const oldQty=n(p.quantityOnHand), oldValue=oldQty*n(p.averageCost), newQty=oldQty+qty;
          const newAverage=(oldValue+qty*unitCost)/newQty;
          tx.update(productRef,{quantityOnHand:newQty,averageCost:newAverage,stockStatus:"On Stock",updatedAt:serverTimestamp()});
          const purchaseDate=movement.date||new Date().toISOString().slice(0,10);const batchRef=doc(collection(db,`${base}/stockBatches`));const batchSellingPrice=n(movement.batchSellingPrice||p.sellingPrice)*fxToUsd;tx.set(batchRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,quantityPurchased:qty,quantityRemaining:qty,unitCost,sellingPrice:batchSellingPrice,totalCost:qty*unitCost,expectedRetailValue:qty*batchSellingPrice,date:purchaseDate,counterparty:movement.counterparty||"",note:movement.note||"",currency,createdAt:serverTimestamp()});tx.set(moveRef,{businessId:p.businessId,productId:p.id||movement.productId,productName:p.name,type:"purchase",quantity:qty,unitCost,totalCost:qty*unitCost,originalUnitCost,sellingPrice:batchSellingPrice,batchId:batchRef.id,currency,fxToUsd,paymentMethod:movement.paymentMethod||"cash",counterparty:movement.counterparty||"",date:purchaseDate,note:movement.note,createdAt:serverTimestamp()});
          const transactionDate=movement.date||new Date().toISOString().slice(0,10);
          tx.set(entryRef,{sourceMovementId:moveRef.id,businessId:p.businessId,type:"stock",paymentMethod:movement.paymentMethod||"cash",counterparty:movement.counterparty||"",amount:qty*unitCost,originalAmount:qty*originalUnitCost,currency,fxToUsd,units:qty,unit:p.unit,productId:movement.productId,description:"Stock purchase: "+p.name+(movement.note?" — "+movement.note:""),date:transactionDate,recordedAt:Date.now(),createdAt:serverTimestamp()});
          tx.set(purchaseJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Inventory purchase: "+p.name+(movement.counterparty?" — "+movement.counterparty:""), debitAccount:"1200",creditAccount:movement.paymentMethod==="credit"?"2000":"1000",amount:qty*unitCost,debit:qty*unitCost,credit:qty*unitCost,currency:"USD",originalCurrency:currency,originalAmount:qty*originalUnitCost,fxToUsd,source:"inventory_purchase",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});
        }else if(mode==="sale"){
          if(String(p.stockStatus||"On Stock")==="Off Stock")throw new Error("This item is marked Off Stock. Switch it On Stock before recording a sale.");
          const onHand=n(p.quantityOnHand);
          if(qty>onHand)throw new Error("Insufficient stock. Available: "+onHand+" "+p.unit+".");
          const batchSnap=await tx.get(query(collection(db,`${base}/stockBatches`),where("productId","==",movement.productId)));
          const availableBatches=batchSnap.docs.map(d=>({id:d.id,...d.data()})).filter(b=>n(b.quantityRemaining)>0).sort((a,b)=>String(a.date||"").localeCompare(String(b.date||"")));
          let remainingToSell=qty,batchCogs=0,batchRevenue=0;const batchAllocations=[];
          for(const batch of availableBatches){if(remainingToSell<=0)break;const take=Math.min(remainingToSell,n(batch.quantityRemaining));const price=n(movement.unitPrice)>0?n(movement.unitPrice)*fxToUsd:(n(batch.sellingPrice)||n(p.sellingPrice));batchCogs+=take*n(batch.unitCost);batchRevenue+=take*price;batchAllocations.push({batchId:batch.id,quantity:take});tx.update(doc(db,`${base}/stockBatches`,batch.id),{quantityRemaining:n(batch.quantityRemaining)-take,updatedAt:serverTimestamp()});remainingToSell-=take;}
          if(remainingToSell>0){batchCogs+=remainingToSell*n(p.averageCost);batchRevenue+=remainingToSell*(n(movement.unitPrice)||n(p.sellingPrice))*fxToUsd;}
          const originalUnitPrice=batchRevenue/qty,unitPrice=originalUnitPrice;
          if(batchRevenue<=0)throw new Error("Enter a selling price for this stock batch.");
          const cogs=batchCogs, revenue=batchRevenue;
          tx.update(productRef,{quantityOnHand:onHand-qty,updatedAt:serverTimestamp()});
          tx.set(moveRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,type:"sale",quantity:-qty,unitCost:n(p.averageCost),totalCost:cogs,sellingPrice:unitPrice,originalUnitPrice,currency,fxToUsd,totalRevenue:revenue,batchCostOfSales:cogs,batchAllocations,paymentMethod:movement.paymentMethod||"cash",counterparty:movement.counterparty||"",date:new Date().toISOString().slice(0,10),note:movement.note,createdAt:serverTimestamp()});
          const transactionDate=new Date().toISOString().slice(0,10);
          tx.set(entryRef,{sourceMovementId:moveRef.id,businessId:p.businessId,type:"sale",paymentMethod:movement.paymentMethod||"cash",counterparty:movement.counterparty||"",amount:revenue,originalAmount:revenue/fxToUsd,currency,fxToUsd,cogs,units:qty,unit:p.unit,productId:movement.productId,description:"Stock sale: "+p.name+(movement.note?" — "+movement.note:""),date:transactionDate,recordedAt:Date.now(),createdAt:serverTimestamp()});
          tx.set(saleJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Inventory sale: "+p.name+(movement.counterparty?" — "+movement.counterparty:""), debitAccount:movement.paymentMethod==="credit"?"1100":"1000",creditAccount:"4000",amount:revenue,debit:revenue,credit:revenue,currency:"USD",originalCurrency:currency,originalAmount:revenue/fxToUsd,fxToUsd,source:"inventory_sale",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});
          tx.set(cogsJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Cost of goods sold: "+p.name, debitAccount:"5000",creditAccount:"1200",amount:cogs,debit:cogs,credit:cogs,currency:"USD",originalCurrency:"USD",originalAmount:cogs,fxToUsd:1,source:"inventory_cogs",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});
        }else if(mode==="waste"){
          const onHand=n(p.quantityOnHand);
          if(qty>onHand)throw new Error("Wastage / damage quantity exceeds available stock.");
          const writeOff=qty*n(p.averageCost),transactionDate=movement.date||new Date().toISOString().slice(0,10);
          tx.update(productRef,{quantityOnHand:onHand-qty,updatedAt:serverTimestamp()});
          tx.set(moveRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,type:"wastage_damage",quantity:-qty,unitCost:n(p.averageCost),totalCost:writeOff,date:transactionDate,note:movement.note,createdAt:serverTimestamp()});
          tx.set(entryRef,{sourceMovementId:moveRef.id,businessId:p.businessId,type:"adjustment",amount:writeOff,units:qty,unit:p.unit,productId:movement.productId,description:"Stock write-off: "+p.name+(movement.note?" — "+movement.note:""),date:transactionDate,recordedAt:Date.now(),createdAt:serverTimestamp()});
          if(writeOff>0)tx.set(purchaseJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Inventory wastage / damage: "+p.name,debitAccount:"6000",creditAccount:"1200",amount:writeOff,debit:writeOff,credit:writeOff,currency:"USD",source:"inventory_writeoff",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});
        }else{
          const onHand=n(p.quantityOnHand),difference=qty-onHand;
          if(Math.abs(difference)<0.000001)throw new Error("The physical count matches the system quantity; no adjustment is needed.");
          const adjustmentValue=Math.abs(difference)*n(p.averageCost),transactionDate=movement.date||new Date().toISOString().slice(0,10);
          tx.update(productRef,{quantityOnHand:qty,updatedAt:serverTimestamp()});
          tx.set(moveRef,{businessId:p.businessId,productId:movement.productId,productName:p.name,type:"stocktake_adjustment",quantity:difference,unitCost:n(p.averageCost),totalCost:adjustmentValue,date:transactionDate,note:movement.note,createdAt:serverTimestamp()});
          if(difference<0){tx.set(entryRef,{sourceMovementId:moveRef.id,businessId:p.businessId,type:"adjustment",amount:adjustmentValue,units:-difference,unit:p.unit,productId:movement.productId,description:"Stocktake shortage: "+p.name+(movement.note?" — "+movement.note:""),date:transactionDate,recordedAt:Date.now(),createdAt:serverTimestamp()});if(adjustmentValue>0)tx.set(purchaseJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Stocktake shortage: "+p.name,debitAccount:"6300",creditAccount:"1200",amount:adjustmentValue,debit:adjustmentValue,credit:adjustmentValue,currency:"USD",source:"inventory_stocktake_shortage",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});}
          else if(adjustmentValue>0)tx.set(purchaseJournalRef,{businessId:p.businessId,date:transactionDate,memo:"Stocktake surplus: "+p.name,debitAccount:"1200",creditAccount:"4900",amount:adjustmentValue,debit:adjustmentValue,credit:adjustmentValue,currency:"USD",source:"inventory_stocktake_surplus",sourceId:moveRef.id,status:"posted",createdAt:serverTimestamp(),createdBy:user.uid});
        }
        tx.set(auditRef,{action:mode==="purchase"?"stock_purchase":mode==="historical_purchase"?"historical_purchase_recorded":mode==="sale"?"stock_sale":mode==="waste"?"stock_writeoff":"stocktake",entity:"stockMovements",entityId:moveRef.id,businessId:p.businessId,actorUid:user.uid,createdAt:serverTimestamp()});
      });
      setShowMovement(false);setMovement({productId:"",quantity:"",unitCost:"",unitPrice:"",note:"",paymentMethod:"cash",counterparty:"",currency:"USD",fxToUsd:"1"});setMessage(mode==="historical_purchase"?"Historical purchase recorded; current stock and cash were not changed.":mode==="purchase"?"Purchase recorded and weighted-average cost recalculated.":mode==="sale"?"Sale recorded, stock deducted and cost of goods sold calculated.":mode==="waste"?"Wastage / damage recorded and inventory written off.":"Physical stocktake saved and inventory adjusted.");await refresh();await onDataChanged?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }

  const movementProduct=products.find(p=>p.id===movement.productId);const expectedRetailTotal=visible.reduce((sum,p)=>sum+batchStats(p).retail,0);
  return <div>
    <div className="section-intro"><div><h1>Inventory ledger</h1><p className="muted">Item-level stock, weighted-average costing and linked sales records.</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="outline" onClick={()=>{setMode("historical_purchase");setMovement({productId:"",quantity:"",totalCost:"",batchSellingPrice:"",date:"",note:"",paymentMethod:"cash",counterparty:"",currency:"USD",fxToUsd:"1"});setShowMovement(true)}}>Record old purchase (history only)</button><button className="outline" onClick={()=>{setMode("purchase");setMovement({productId:"",quantity:"",unitCost:"",unitPrice:"",note:"",paymentMethod:"cash",counterparty:"",currency:"USD",fxToUsd:"1"});setShowMovement(true)}}>Record purchase</button><button className="primary" onClick={()=>{setMode("sale");setMovement({productId:"",quantity:"",unitCost:"",unitPrice:"",note:"",paymentMethod:"cash",counterparty:""});setShowMovement(true)}}>Record sale</button><button className="outline" onClick={()=>{setMode("waste");setMovement({productId:"",quantity:"",unitCost:"",unitPrice:"",note:"",paymentMethod:"cash",counterparty:""});setShowMovement(true)}}>Record wastage / damage</button><button className="outline" onClick={()=>{setMode("stocktake");setMovement({productId:"",quantity:"",unitCost:"",unitPrice:"",note:"",paymentMethod:"cash",counterparty:""});setShowMovement(true)}}>Record stocktake</button></div></div>
    {error&&<div className="notice error" style={{margin:"0 0 12px"}}>{error}<button onClick={()=>setError("")}>Dismiss</button></div>}
    {message&&<div className="notice" style={{margin:"0 0 12px",background:"#e7f3e9",color:"#285b3b"}}>{message}<button onClick={()=>setMessage("")}>Dismiss</button></div>}
    {products.some(p=>p.openingBalance)&&<div className="notice" style={{margin:"0 0 12px"}}>Some opening stock was preloaded from owner-supplied history. Confirm physical quantities and estimated costs before relying on stock value or profit. These opening balances have not been posted to the accounting ledger.</div>}
    <div className="filter-row"><label>Business<select value={businessId} onChange={e=>setBusinessId(e.target.value)}><option value="all">All businesses</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label style={{display:"flex",alignItems:"center",gap:6}}><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/> Show archived items</label><button className="outline" onClick={()=>{setEditingProduct(null);setProductForm({businessId:businessId==="all"?"":businessId,name:"",sku:"",unit:"units",reorderLevel:"",averageCost:"",sellingPrice:"",quantityOnHand:"",stockStatus:"On Stock"});setShowProduct(true)}}>+ Add stock item</button></div>
    <div className="inventory-edit-hint"><b>How to read this page:</b> Current stock is what remains physically available. Purchase history shows every delivery ever recorded. Sales history shows what has left the shop. Old purchases stay in the register even after they are sold.</div>
    <div className="stats-grid"><div className="stat-card"><div className="stat-top">Stock items</div><strong>{visible.length}</strong><small>Registered products</small></div><div className="stat-card"><div className="stat-top">Expected selling value</div><strong>{usd(expectedRetailTotal)}</strong><small>Remaining quantity × each batch selling price</small></div><div className="stat-card"><div className="stat-top">Inventory cost value</div><strong>{totalValue===null?"Incomplete":usd(totalValue)}</strong><small>Remaining stock valued at actual purchase-batch cost</small></div><div className="stat-card"><div className="stat-top">Low-stock alerts</div><strong>{low.length}</strong><small>At or below reorder level</small></div><div className="stat-card"><div className="stat-top">Stock movements</div><strong>{visibleMoves.length}</strong><small>Purchases and sales recorded</small></div></div>
    <div className="inventory-tabs" role="tablist" aria-label="Inventory views" style={{display:"flex",gap:8,flexWrap:"wrap",margin:"16px 0"}}>
      <button type="button" className={activeView==="stock"?"primary":"outline"} onClick={()=>setActiveView("stock")}>Current stock</button>
      <button type="button" className={activeView==="purchases"?"primary":"outline"} onClick={()=>setActiveView("purchases")}>Purchase history ({batches.filter(b=>businessId==="all"||b.businessId===businessId).length})</button>
      <button type="button" className={activeView==="sales"?"primary":"outline"} onClick={()=>setActiveView("sales")}>Sales history ({visibleMoves.filter(m=>m.type==="sale").length})</button>
      <button type="button" className={activeView==="movements"?"primary":"outline"} onClick={()=>setActiveView("movements")}>All movements ({visibleMoves.length})</button>
    </div>
    {activeView==="stock"&&<section className="panel"><div className="panel-head"><div><h3>Current stock</h3><p className="muted">Weighted-average cost updates when purchases are recorded.</p></div></div><div className="table-wrap"><table><thead><tr><th>Item</th><th>Business</th><th>SKU</th><th>On hand</th><th>Avg purchase cost</th><th>Selling price</th><th>Stock cost value</th><th>Expected selling value</th><th>Potential gross profit</th><th>Sales revenue</th><th>Gross profit</th><th>Purchased</th><th>Sold</th><th>Reorder at</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visible.map(p=><tr key={p.id}><td><input aria-label="Item name" defaultValue={p.name} onBlur={e=>e.target.value!==p.name&&saveCell(p,"name",e.target.value)} /></td><td><select aria-label="Business" defaultValue={p.businessId} onChange={e=>saveCell(p,"businessId",e.target.value)}>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></td><td><input aria-label="SKU" defaultValue={p.sku||""} onBlur={e=>e.target.value!==(p.sku||"")&&saveCell(p,"sku",e.target.value)} /></td><td><input aria-label="Stock on hand" type="number" min="0" step="0.001" defaultValue={n(p.quantityOnHand)} onBlur={e=>n(e.target.value)!==n(p.quantityOnHand)&&saveCell(p,"quantityOnHand",e.target.value)} style={{width:90}} /> {p.unit}</td><td><input aria-label="Average purchase cost" type="number" min="0" step="0.0001" defaultValue={n(p.averageCost)} onBlur={e=>n(e.target.value)!==n(p.averageCost)&&saveCell(p,"averageCost",e.target.value)} style={{width:90}} /></td><td><input aria-label="Selling price" type="number" min="0" step="0.0001" defaultValue={n(p.sellingPrice)} onBlur={e=>n(e.target.value)!==n(p.sellingPrice)&&saveCell(p,"sellingPrice",e.target.value)} style={{width:90}} /></td><td>{usd(n(p.quantityOnHand)*n(p.averageCost))}</td><td>{usd(batchStats(p).retail)}</td><td>{batchStats(p).potentialProfit===null?"Incomplete":usd(batchStats(p).potentialProfit)}</td><td>{usd(productStats(p).revenue)}</td><td>{productStats(p).profit===null?"Incomplete":usd(productStats(p).profit)}</td><td>{productStats(p).bought} {p.unit}</td><td>{productStats(p).sold} {p.unit}</td><td><input aria-label="Reorder level" type="number" min="0" step="0.01" defaultValue={n(p.reorderLevel)} onBlur={e=>n(e.target.value)!==n(p.reorderLevel)&&saveCell(p,"reorderLevel",e.target.value)} style={{width:75}} /></td><td>{p.stockStatus||"On Stock"} · {p.active===false?"Archived":n(p.quantityOnHand)<=n(p.reorderLevel)?"LOW STOCK":"OK"}</td><td><button className="outline" onClick={async()=>{const next=(p.stockStatus||"On Stock")==="On Stock"?"Off Stock":"On Stock";await updateDoc(doc(db,`${base}/products`,p.id),{stockStatus:next,updatedAt:serverTimestamp()});await refresh();await onDataChanged?.();setMessage("Stock status changed to "+next+".");}}>{p.stockStatus==="Off Stock"?"Put On Stock":"Off Stock"}</button> <button className="outline" onClick={()=>editProduct(p)}>Edit all fields</button> <button className="outline" onClick={()=>archiveProduct(p)} disabled={busy||n(p.quantityOnHand)!==0}>Archive</button> <button className="outline" onClick={()=>deleteProduct(p)} disabled={busy}>Delete</button></td></tr>)}</tbody></table>{!visible.length&&<div className="empty">No stock items yet. Add a product, then record its opening purchase.</div>}</div></section>
    }
    {activeView==="purchases"&&<section className="panel"><div className="panel-head"><div><h3>Purchase register</h3><p className="muted">One row per purchase. Edit any entry field; expected sales and potential gross profit calculate automatically. All amounts are USD.</p></div></div><div className="table-wrap"><table><thead><tr><th>Purchase date</th><th>Stock item</th><th>Supplier</th><th>Total paid ($)</th><th>Quantity purchased (kg / units)</th><th>Cost per kg / unit ($)</th><th>Selling price per kg / unit ($)</th><th>Quantity remaining</th><th>Expected sales value ($)</th><th>Potential gross profit ($)</th><th>Note</th><th>Price editor</th></tr></thead><tbody>{batches.filter(b=>businessId==="all"||b.businessId===businessId).map(b=><tr key={b.id}><td><input aria-label="Purchase date" type="date" defaultValue={b.date||""} onBlur={e=>e.target.value!==b.date&&saveBatchCell(b,"date",e.target.value)}/></td><td>{b.productName}</td><td><input aria-label="Supplier" defaultValue={b.counterparty||""} onBlur={e=>e.target.value!==(b.counterparty||"")&&saveBatchCell(b,"counterparty",e.target.value)}/></td><td><input aria-label="Total paid" type="number" min="0" step="0.01" defaultValue={n(b.totalCost)} onBlur={e=>n(e.target.value)!==n(b.totalCost)&&saveBatchCell(b,"totalCost",e.target.value)} style={{width:105}}/></td><td><input aria-label="Quantity purchased" type="number" min="0.001" step="0.001" defaultValue={n(b.quantityPurchased)} onBlur={e=>n(e.target.value)!==n(b.quantityPurchased)&&saveBatchCell(b,"quantityPurchased",e.target.value)} style={{width:115}}/></td><td><input aria-label="Cost per kg or unit" type="number" min="0" step="0.0001" defaultValue={n(b.unitCost)} onBlur={e=>n(e.target.value)!==n(b.unitCost)&&saveBatchCell(b,"unitCost",e.target.value)} style={{width:105}}/></td><td><input aria-label="Selling price per kg or unit" type="number" min="0" step="0.0001" defaultValue={n(b.sellingPrice)} onBlur={e=>n(e.target.value)!==n(b.sellingPrice)&&saveBatchCell(b,"sellingPrice",e.target.value)} style={{width:110}}/></td><td><input aria-label="Quantity remaining" type="number" min="0" step="0.001" defaultValue={n(b.quantityRemaining)} onBlur={e=>n(e.target.value)!==n(b.quantityRemaining)&&saveBatchCell(b,"quantityRemaining",e.target.value)} style={{width:105}}/></td><td>{usd(n(b.quantityRemaining)*n(b.sellingPrice))}</td><td>{n(b.unitCost)>0?usd(n(b.quantityRemaining)*(n(b.sellingPrice)-n(b.unitCost))):"Incomplete"}</td><td><input aria-label="Purchase note" defaultValue={b.note||""} onBlur={e=>e.target.value!==(b.note||"")&&saveBatchCell(b,"note",e.target.value)}/></td><td><button type="button" className="primary" onClick={()=>openBatchPriceEditor(b)}>Edit prices & profit</button></td></tr>)}</tbody></table>{!batches.length&&<div className="empty">New purchases and opening stock will appear here as separate editable batches.</div>}</div></section>

    }
    {activeView==="sales"&&<section className="panel"><div className="panel-head"><div><h3>Sales history</h3><p className="muted">Every recorded stock sale, including sales already deducted from current stock. Revenue and cost are historical and remain visible after stock is sold.</p></div></div><div className="table-wrap"><table><thead><tr><th>Date</th><th>Item</th><th>Quantity sold</th><th>Revenue</th><th>Cost of goods sold</th><th>Gross profit</th><th>Note</th></tr></thead><tbody>{visibleMoves.filter(m=>m.type==="sale").map(m=><tr key={m.id}><td>{fmtDate(m.date)}</td><td>{m.productName}</td><td>{Math.abs(n(m.quantity))}</td><td>{usd(m.totalRevenue)}</td><td>{(n(m.totalCost)||n(m.batchCostOfSales))>0?usd(n(m.totalCost)||n(m.batchCostOfSales)):"Incomplete"}</td><td>{(n(m.totalCost)||n(m.batchCostOfSales))>0?usd(n(m.totalRevenue)-(n(m.totalCost)||n(m.batchCostOfSales))):"Incomplete"}</td><td>{m.note||"—"}</td></tr>)}</tbody></table>{!visibleMoves.some(m=>m.type==="sale")&&<div className="empty">No stock sales recorded yet.</div>}</div></section>}
    {activeView==="movements"&&<section className="panel"><div className="panel-head"><div><h3>Stock movement history</h3><p className="muted">A traceable record of purchases and sales. Movements are not silently overwritten.</p></div></div><div className="table-wrap"><table><thead><tr><th>Date</th><th>Item</th><th>Type</th><th>Quantity</th><th>Unit cost</th><th>Movement value</th><th>Note</th><th>Actions</th></tr></thead><tbody>{visibleMoves.map(m=><tr key={m.id}><td>{fmtDate(m.date)}</td><td>{m.productName}</td><td>{m.type}</td><td>{m.quantity}</td><td>{usd(m.unitCost)}</td><td>{usd(m.type==="sale"?m.totalRevenue:m.totalCost)}</td><td>{m.note||"—"}</td><td><button className="icon-btn danger-text" title="Delete this stock movement" onClick={()=>deleteMovement(m)}>×</button></td></tr>)}</tbody></table>{!visibleMoves.length&&<div className="empty">No stock movements recorded yet.</div>}</div></section>
}
    {showProduct&&<div className="modal-backdrop"><div className="modal"><div className="modal-head"><h2>{editingProduct?"Edit stock item":"Add stock item"}</h2><button className="icon-btn" onClick={()=>setShowProduct(false)}>×</button></div><form className="stack" onSubmit={addProduct}><label>Item name<input required value={productForm.name} onChange={e=>setProductForm({...productForm,name:e.target.value})} placeholder="e.g. Russian sausages"/></label><label>Business<select required value={productForm.businessId} onChange={e=>setProductForm({...productForm,businessId:e.target.value})}><option value="">Choose business</option>{businesses.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><div className="form-grid"><label>SKU / code<input value={productForm.sku} onChange={e=>setProductForm({...productForm,sku:e.target.value})}/></label><label>Unit<input required value={productForm.unit} onChange={e=>setProductForm({...productForm,unit:e.target.value})} placeholder="bottles, kg, units"/></label></div><label>{editingProduct?"Stock quantity / physical count":"Opening stock quantity"}<input type="number" min="0" step="0.001" value={productForm.quantityOnHand} onChange={e=>setProductForm({...productForm,quantityOnHand:e.target.value})}/><small>{editingProduct?"Changing this creates a stock adjustment in the movement history.":"Enter zero if you are registering the item before receiving stock."}</small></label><label>Alert when stock reaches<input type="number" min="0" step="0.01" value={productForm.reorderLevel} onChange={e=>setProductForm({...productForm,reorderLevel:e.target.value})}/></label><div className="form-grid"><label>Stock status<select value={productForm.stockStatus||"On Stock"} onChange={e=>setProductForm({...productForm,stockStatus:e.target.value})}><option>On Stock</option><option>Off Stock</option></select></label><label>Average purchase cost per unit (USD)<input type="number" min="0" step="0.0001" value={productForm.averageCost} onChange={e=>setProductForm({...productForm,averageCost:e.target.value})}/></label><label>Selling price per unit (USD)<input type="number" min="0" step="0.0001" value={productForm.sellingPrice} onChange={e=>setProductForm({...productForm,sellingPrice:e.target.value})}/></label></div><p className="muted">Changing average cost updates inventory valuation. It does not rewrite old purchase or sale records.</p><div className="form-actions"><button type="button" className="outline" onClick={()=>setShowProduct(false)}>Cancel</button><button className="primary" disabled={busy}>{busy?"Saving…":editingProduct?"Save changes":"Create item"}</button></div></form></div></div>}
    {editingBatch&&<div className="modal-backdrop"><div className="modal"><div className="modal-head"><h2>Edit purchase price & profit</h2><button type="button" className="icon-btn" onClick={()=>setEditingBatch(null)}>×</button></div><p className="muted"><b>{editingBatch.productName}</b> · {n(editingBatch.quantityRemaining)} remaining of {n(editingBatch.quantityPurchased)} {products.find(p=>p.id===editingBatch.productId)?.unit||"units"}</p><form className="stack" onSubmit={saveBatchPriceEditor}><label>Total amount paid for this purchase (USD)<input type="number" min="0" step="0.01" required value={batchPriceForm.totalCost} onChange={e=>setBatchPriceForm(v=>({...v,totalCost:e.target.value}))}/></label><label>Selling price per kg / unit (USD)<input type="number" min="0" step="0.0001" required value={batchPriceForm.sellingPrice} onChange={e=>setBatchPriceForm(v=>({...v,sellingPrice:e.target.value}))}/></label><div className="stats-grid"><div className="stat-card"><div className="stat-top">Purchase cost per unit</div><strong>{usd(n(editingBatch.quantityPurchased)>0?n(batchPriceForm.totalCost)/n(editingBatch.quantityPurchased):0)}</strong></div><div className="stat-card"><div className="stat-top">Gross profit per unit</div><strong>{usd(n(batchPriceForm.sellingPrice)-(n(editingBatch.quantityPurchased)>0?n(batchPriceForm.totalCost)/n(editingBatch.quantityPurchased):0))}</strong></div><div className="stat-card"><div className="stat-top">Expected profit on remaining stock</div><strong>{usd(n(editingBatch.quantityRemaining)*(n(batchPriceForm.sellingPrice)-(n(editingBatch.quantityPurchased)>0?n(batchPriceForm.totalCost)/n(editingBatch.quantityPurchased):0)))}</strong></div></div><p className="hint">Profit is calculated automatically from selling price minus purchase cost. Saving updates the purchase batch and recalculates inventory costing; previous sales are not rewritten.</p><div className="form-actions"><button type="button" className="outline" onClick={()=>setEditingBatch(null)}>Cancel</button><button className="primary" disabled={busy}>{busy?"Saving…":"Save prices"}</button></div></form></div></div>}
    {showMovement&&<div className="modal-backdrop"><div className="modal"><div className="modal-head"><h2>{mode==="historical_purchase"?"Record old purchase (history only)":mode==="purchase"?"Record stock purchase":mode==="sale"?"Record stock sale":mode==="waste"?"Record wastage / damage":"Record physical stocktake"}</h2><button className="icon-btn" onClick={()=>setShowMovement(false)}>×</button></div><form className="stack" onSubmit={saveMovement}><label>Stock item<select required value={movement.productId} onChange={e=>{const p=visible.find(x=>x.id===e.target.value);setMovement({...movement,productId:e.target.value,unitPrice:""});}}><option value="">Choose item</option>{visible.map(p=><option key={p.id} value={p.id}>{p.name} — {n(p.quantityOnHand)} {p.unit} available</option>)}</select></label>{movementProduct&&<p className="muted">Available: {n(movementProduct.quantityOnHand)} {movementProduct.unit} · Average cost: {usd(movementProduct.averageCost)}</p>}<label>Transaction date<input type="date" value={movement.date||new Date().toISOString().slice(0,10)} onChange={e=>setMovement({...movement,date:e.target.value})}/></label><label>{mode==="stocktake"?"Physical quantity counted":"Quantity"}<input type="number" min={mode==="stocktake"?"0":"0.001"} step="0.001" required value={movement.quantity} onChange={e=>setMovement({...movement,quantity:e.target.value})}/></label>{["purchase","historical_purchase","sale"].includes(mode)&&<div className="form-grid"><label>Transaction currency<select value={movement.currency||"USD"} onChange={e=>setMovement({...movement,currency:e.target.value,fxToUsd:e.target.value==="USD"?"1":""})}>{["USD","ZAR","ZWL","BWP","GBP","EUR","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>USD per 1 unit of currency<input type="number" min="0.0000001" step="0.0000001" required value={movement.currency==="USD"?"1":movement.fxToUsd} disabled={movement.currency==="USD"} onChange={e=>setMovement({...movement,fxToUsd:e.target.value})}/></label></div>}{["purchase","sale"].includes(mode)&&<><label>Payment method<select value={movement.paymentMethod} onChange={e=>setMovement({...movement,paymentMethod:e.target.value})}><option value="cash">Paid now / cash</option><option value="credit">On credit</option></select></label>{["purchase","historical_purchase"].includes(mode)?<label>Supplier name (optional)<input value={movement.counterparty||""} onChange={e=>setMovement({...movement,counterparty:e.target.value})} placeholder="Who supplied this stock?"/></label>:movement.paymentMethod==="credit"&&<label>Customer name<input required value={movement.counterparty} onChange={e=>setMovement({...movement,counterparty:e.target.value})}/></label>}</>}{["purchase","historical_purchase"].includes(mode)?<><label>{mode==="historical_purchase"?"Historical total purchase amount":"Total purchase amount paid"} ({movement.currency||"USD"})<input type="number" min="0.001" step="0.01" required value={movement.totalCost||""} onChange={e=>setMovement({...movement,totalCost:e.target.value})}/></label><label>Selling price per unit for THIS purchase batch ({movement.currency||"USD"})<input type="number" min="0" step="0.001" required value={movement.batchSellingPrice||""} onChange={e=>setMovement({...movement,batchSellingPrice:e.target.value})}/><small>EMPIRE HQ calculates the purchase cost per kg/unit and expected profit automatically. You only need the total amount paid and your selling price.</small></label></>:mode==="sale"?<label>Optional sale price override per unit ({movement.currency||"USD"})<input type="number" min="0" step="0.001" value={movement.unitPrice} onChange={e=>setMovement({...movement,unitPrice:e.target.value})} placeholder="Leave blank to use each batch selling price"/><small>Leave blank to apply the stored price for each batch automatically.</small></label>:<p className="hint">{mode==="waste"?"This will reduce stock and write off its weighted-average cost as an operating loss. Explain the reason in the note.":"Enter the actual physical count. The system will adjust stock to that quantity and post any shortage or surplus at weighted-average cost."}</p>}<label>Additional note (optional)<input value={movement.note||""} onChange={e=>setMovement({...movement,note:e.target.value})} placeholder="Any extra details"/></label><div className="form-actions"><button type="button" className="outline" onClick={()=>setShowMovement(false)}>Cancel</button><button className="primary" disabled={busy}>{busy?"Saving…":"Save "+(mode==="waste"?"write-off":mode==="stocktake"?"stocktake":mode)}</button></div></form></div></div>}
  </div>;
}

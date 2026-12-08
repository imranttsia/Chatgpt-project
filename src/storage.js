function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('receipt-stash', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('receipts', { keyPath: 'id' });
      request.result.createObjectStore('settings');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Receipt Stash tabs and reload.'));
  });
}

function transact(db, stores, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || new Error('The storage operation was canceled.'));
    operation(transaction, value => { result = value; });
  });
}

export async function receiptStorage() {
  const db = await openDatabase();
  const read = () => {
    const state = {};
    return transact(db, ['receipts', 'settings'], 'readonly', (transaction, done) => {
      const receipts = transaction.objectStore('receipts').getAll();
      const preference = transaction.objectStore('settings').get('hideDemo');
      receipts.onsuccess = () => { state.receipts = receipts.result; };
      preference.onsuccess = () => { state.hideDemo = Boolean(preference.result); };
      done(state);
    });
  };
  return {
    read,
    save: receipt => transact(db, ['receipts', 'settings'], 'readwrite', transaction => {
      transaction.objectStore('receipts').put(receipt);
      transaction.objectStore('settings').put(true, 'hideDemo');
    }),
    remove: id => transact(db, ['receipts'], 'readwrite', transaction => {
      transaction.objectStore('receipts').delete(id);
    }),
    hideDemo: () => transact(db, ['settings'], 'readwrite', transaction => {
      transaction.objectStore('settings').put(true, 'hideDemo');
    }),
  };
}

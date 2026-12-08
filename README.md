# Receipt Stash

A browser-based organizer for grocery bills and other receipts. Save a merchant, date, category, amount, currency, notes, and an optional photo or PDF up to 20 MB.

## Run locally

Use Node.js 20.19+ or 22.12+.

```sh
npm ci
npm run dev -- --port 3000
```

Open the URL printed by Vite. Run `npm run build` to create a production build in `dist/`.

## Using the app

- Choose **Add receipt** to record an expense and attach a file.
- Select a merchant to edit a receipt, view or download its attachment, or delete it.
- Search by merchant, category, notes, or attachment filename. **Export CSV** downloads the matching receipt details. Download attachments from their individual receipts.
- The default examples disappear after you save your first receipt or choose **Hide samples**. Spending totals group amounts by currency.
- Receipt details and files are saved in this browser's IndexedDB. Use the same browser profile and app URL to access them. Clearing site data deletes the collection.

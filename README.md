# 🛒 Nizem ER — Demo

**Arabic (RTL) shop-management system** — point of sale, inventory, purchasing, suppliers, customers & debts, cashbox and profit reports, all in one place.

> ⚠️ This is a **demo edition**. It has no real data: every time you run it, a temporary database with sample data is created, and it is deleted as soon as you stop the app.

نظام عربي لإدارة المحل بالكامل من مكان واحد: كاشير بالباركود، مخزون، مشتريات، موردين، عملاء وديون، خزينة وتقارير أرباح.
**دي نسخة تجريبية** — مفيهاش أي بيانات حقيقية، وقاعدة البيانات مؤقتة وبتتمسح أول ما تقفل البرنامج.

## ✨ Features
- 🧾 **POS / cashier** with barcode scanning, discounts and payment methods
- 📦 **Inventory** with weighted-average cost, categories, product images and stock counts
- 🚚 **Purchasing** — purchase invoices, receiving, suppliers and price comparison
- 👥 **Customers & debts** tracking
- 💰 **Cashbox, expenses and end-of-day closing**
- 📊 **Profit reports**
- 🔐 **Roles & permissions** (owner / cashier), audit log, secure sessions
- 📱 Mobile-friendly screens

## 🛠 Tech Stack
React · TypeScript · Vite · Tailwind CSS · Node.js · Express · Prisma · SQLite

## 🚀 Run the demo
Requires **Node.js 20+**.
```bash
git clone https://github.com/abdelrahmman200011-crypto/nizem-er-demo.git
cd nizem-er-demo
npm run install:all
npm run demo
```
Then open **http://localhost:4000** and log in:

| Role | Username | Password |
|------|----------|----------|
| Shop owner | `owner` | `demo1234` |
| Cashier | `cashier` | `demo1234` |

Press **Ctrl + C** to stop — the temporary database is deleted automatically.

## 📁 Structure
```
client/   React front-end (Arabic RTL UI)
server/   Express API + Prisma schema + demo seed
scripts/  demo.mjs — creates the temporary demo database and starts the app
```

## 👤 Author
**Abdulrahman Tamer** — Software Solutions Developer
Instagram: [@bdlrhmntmr12](https://www.instagram.com/bdlrhmntmr12/)

## 📄 License
All rights reserved — demo / portfolio use only. See [LICENSE.txt](LICENSE.txt).

// لایه دیتابیس MySQL فروشگاه جلوه
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'jelveh',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4_unicode_ci',
  decimalNumbers: true // DECIMAL -> Number
});

function uid(prefix = 'id') {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
// فرار کاراکترهای خاص LIKE (٪ و _ و بک‌اسلش) در جست‌وجوها
function likeEsc(s) {
  return String(s || '').replace(/[\\%_]/g, c => '\\' + c);
}

let initialized = false;
async function ensureColumn(table, column, ddl) {
  const [rows] = await pool.query(
    `SELECT 1 AS x FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]);
  if (!rows.length) await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
}

async function init() {
  if (initialized) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    stock INT NOT NULL DEFAULT 0,
    supplier VARCHAR(255) DEFAULT '',
    purchase_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    sale_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_products_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await pool.query(`CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(32) NOT NULL UNIQUE,
    national_id VARCHAR(32) DEFAULT '',
    address TEXT,
    notes TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_customers_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await pool.query(`CREATE TABLE IF NOT EXISTS invoices (
    id VARCHAR(64) PRIMARY KEY,
    number INT NOT NULL UNIQUE,
    customer_id VARCHAR(64),
    customer_name VARCHAR(255) NOT NULL DEFAULT '',
    customer_phone VARCHAR(32) NOT NULL DEFAULT '',
    customer_national_id VARCHAR(32) DEFAULT '',
    customer_address TEXT,
    customer_notes TEXT,
    total DECIMAL(18,0) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_invoices_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await pool.query(`CREATE TABLE IF NOT EXISTS invoice_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL,
    product_id VARCHAR(64),
    product_name VARCHAR(255) NOT NULL DEFAULT '',
    qty INT NOT NULL,
    unit_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    line_total DECIMAL(18,0) NOT NULL DEFAULT 0,
    INDEX idx_items_invoice (invoice_id),
    CONSTRAINT fk_items_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await pool.query(`CREATE TABLE IF NOT EXISTS settings (
    k VARCHAR(64) PRIMARY KEY,
    v VARCHAR(255) NOT NULL DEFAULT ''
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await pool.query(`INSERT IGNORE INTO settings (k, v) VALUES ('invoiceNo', '1000')`);

  // مایگریشن ستون‌های جدید فاکتور (تخفیف / نحوه فروش / توضیحات + کارمزد هر قلم)
  await ensureColumn('invoices', 'discount', `DECIMAL(18,0) NOT NULL DEFAULT 0`);
  await ensureColumn('invoices', 'payment', `VARCHAR(16) NOT NULL DEFAULT 'نقدی'`);
  await ensureColumn('invoices', 'notes', `TEXT`);
  await ensureColumn('invoice_items', 'fee', `DECIMAL(18,0) NOT NULL DEFAULT 0`);

  initialized = true;
}

// ---------- mappers ----------
const mapProduct = r => r && {
  id: r.id, name: r.name, stock: Number(r.stock),
  supplier: r.supplier || '', purchasePrice: Number(r.purchase_price),
  salePrice: Number(r.sale_price), createdAt: r.created_at
};
const mapCustomer = r => r && {
  id: r.id, name: r.name, phone: r.phone,
  nationalId: r.national_id || '', address: r.address || '',
  notes: r.notes || '', createdAt: r.created_at
};
function mapInvoice(r, items = []) {
  if (!r) return null;
  const lines = items.map(it => ({
    productId: it.product_id, productName: it.product_name,
    qty: Number(it.qty), unitPrice: Number(it.unit_price),
    fee: Number(it.fee || 0), // کارمزد هر واحد (فقط فروش غیرنقدی)
    lineTotal: Number(it.line_total)
  }));
  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const feeTotal = lines.reduce((s, l) => s + l.qty * l.fee, 0);
  const discount = Number(r.discount || 0);
  return {
    id: r.id, number: Number(r.number), customerId: r.customer_id,
    customer: {
      id: r.customer_id, name: r.customer_name, phone: r.customer_phone,
      nationalId: r.customer_national_id || '', address: r.customer_address || '',
      notes: r.customer_notes || ''
    },
    items: lines, subtotal, feeTotal, discount,
    total: Number(r.total != null ? r.total : subtotal + feeTotal - discount),
    payment: r.payment || 'نقدی', notes: r.notes || '',
    createdAt: r.created_at
  };
}

// ---------- products ----------
async function listProducts(q) {
  await init();
  if (q && q.trim()) {
    const like = `%${likeEsc(q.trim())}%`;
    const [rows] = await pool.query(`SELECT * FROM products WHERE name LIKE ? OR supplier LIKE ? ORDER BY created_at DESC`, [like, like]);
    return rows.map(mapProduct);
  }
  const [rows] = await pool.query(`SELECT * FROM products ORDER BY created_at DESC`);
  return rows.map(mapProduct);
}
async function getProduct(id) { await init(); const [rows] = await pool.query(`SELECT * FROM products WHERE id = ?`, [id]); return mapProduct(rows[0]); }
async function createProduct({ name, stock, supplier, purchasePrice, salePrice }) {
  await init();
  const id = uid('p');
  await pool.query(`INSERT INTO products (id, name, stock, supplier, purchase_price, sale_price) VALUES (?,?,?,?,?,?)`,
    [id, name, stock, supplier, purchasePrice, salePrice]);
  return getProduct(id);
}
async function updateProduct(id, { name, stock, supplier, purchasePrice, salePrice }) {
  await init();
  await pool.query(`UPDATE products SET name=?, stock=?, supplier=?, purchase_price=?, sale_price=? WHERE id=?`,
    [name, stock, supplier, purchasePrice, salePrice, id]);
}
async function deleteProduct(id) { await init(); await pool.query(`DELETE FROM products WHERE id = ?`, [id]); }

// ---------- customers ----------
async function listCustomers(q) {
  await init();
  if (q && q.trim()) {
    const like = `%${likeEsc(q.trim())}%`;
    const [rows] = await pool.query(`SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? OR national_id LIKE ? ORDER BY created_at DESC`, [like, like, like]);
    return rows.map(mapCustomer);
  }
  const [rows] = await pool.query(`SELECT * FROM customers ORDER BY created_at DESC`);
  return rows.map(mapCustomer);
}
async function getCustomer(id) { await init(); const [rows] = await pool.query(`SELECT * FROM customers WHERE id = ?`, [id]); return mapCustomer(rows[0]); }
async function findCustomerByPhone(phone) {
  await init();
  const [exact] = await pool.query(`SELECT * FROM customers WHERE phone = ?`, [phone.trim()]);
  if (exact[0]) return mapCustomer(exact[0]);
  const [rows] = await pool.query(`SELECT * FROM customers WHERE phone LIKE ? LIMIT 1`, [`%${likeEsc(phone.trim())}%`]);
  return mapCustomer(rows[0]) || null;
}
async function phoneTaken(phone, exceptId) {
  await init();
  const [rows] = await pool.query(`SELECT id FROM customers WHERE phone = ? AND id <> ?`, [phone.trim(), exceptId || '']);
  return rows.length > 0;
}
async function createCustomer({ name, phone, nationalId, address, notes }) {
  await init();
  const id = uid('c');
  await pool.query(`INSERT INTO customers (id, name, phone, national_id, address, notes) VALUES (?,?,?,?,?,?)`,
    [id, name, phone.trim(), nationalId || '', address || '', notes || '']);
  return getCustomer(id);
}
async function updateCustomer(id, { name, phone, nationalId, address, notes }) {
  await init();
  await pool.query(`UPDATE customers SET name=?, phone=?, national_id=?, address=?, notes=? WHERE id=?`,
    [name, phone.trim(), nationalId || '', address || '', notes || '', id]);
}
async function deleteCustomer(id) { await init(); await pool.query(`DELETE FROM customers WHERE id = ?`, [id]); }

// ---------- invoices ----------
async function listInvoices() {
  await init();
  const [rows] = await pool.query(`SELECT * FROM invoices ORDER BY created_at DESC`);
  const invoices = [];
  for (const r of rows) {
    const [items] = await pool.query(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id`, [r.id]);
    invoices.push(mapInvoice(r, items));
  }
  return invoices;
}
async function getInvoice(id) {
  await init();
  const [rows] = await pool.query(`SELECT * FROM invoices WHERE id = ?`, [id]);
  if (!rows[0]) return null;
  const [items] = await pool.query(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id`, [id]);
  return mapInvoice(rows[0], items);
}

// ثبت فاکتور + کسر موجودی، اتمیک با تراکنش
async function createInvoice(customer, lines, { discount = 0, payment = 'نقدی', notes = '' } = {}) {
  await init();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const locked = [];
    for (const l of lines) {
      const [rows] = await conn.query(`SELECT * FROM products WHERE id = ? FOR UPDATE`, [l.productId]);
      const p = rows[0];
      if (!p) throw new Error('کالا یافت نشد.');
      if (l.qty > Number(p.stock)) throw new Error(`موجودی «${p.name}» کافی نیست. موجودی: ${p.stock}`);
      locked.push({ row: p, qty: l.qty, fee: Math.max(0, Number(l.fee) || 0) });
    }
    for (const { row, qty } of locked) {
      await conn.query(`UPDATE products SET stock = stock - ? WHERE id = ?`, [qty, row.id]);
    }
    const subtotal = locked.reduce((s, x) => s + x.qty * Number(x.row.sale_price), 0);
    const feeTotal = locked.reduce((s, x) => s + x.qty * x.fee, 0); // جمع کارمزد
    discount = Math.min(Math.max(Number(discount) || 0, 0), subtotal + feeTotal); // تخفیف بین صفر تا جمع
    const total = subtotal + feeTotal - discount;
    const [[s]] = await conn.query(`SELECT v FROM settings WHERE k = 'invoiceNo' FOR UPDATE`);
    const number = Number(s.v) + 1;
    await conn.query(`UPDATE settings SET v = ? WHERE k = 'invoiceNo'`, [String(number)]);

    const id = uid('inv');
    await conn.query(`INSERT INTO invoices (id, number, customer_id, customer_name, customer_phone, customer_national_id, customer_address, customer_notes, discount, total, payment, notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, number, customer.id, customer.name, customer.phone, customer.nationalId || '', customer.address || '', customer.notes || '', discount, total, payment, notes || '']);
    for (const x of locked) {
      const unit = Number(x.row.sale_price);
      await conn.query(`INSERT INTO invoice_items (invoice_id, product_id, product_name, qty, unit_price, fee, line_total) VALUES (?,?,?,?,?,?,?)`,
        [id, x.row.id, x.row.name, x.qty, unit, x.fee, x.qty * (unit + x.fee)]);
    }
    await conn.commit();
    return getInvoice(id);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// حذف فاکتور + برگرداندن موجودی
async function deleteInvoice(id) {
  await init();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [items] = await conn.query(`SELECT * FROM invoice_items WHERE invoice_id = ?`, [id]);
    for (const it of items) {
      await conn.query(`UPDATE products SET stock = stock + ? WHERE id = ?`, [it.qty, it.product_id]);
    }
    await conn.query(`DELETE FROM invoices WHERE id = ?`, [id]);
    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// ---------- dashboard ----------
async function getStats() {
  await init();
  const [[p]] = await pool.query(`SELECT COUNT(*) c, COALESCE(SUM(stock),0) s, COALESCE(SUM(stock * sale_price),0) v FROM products`);
  const [[c]] = await pool.query(`SELECT COUNT(*) c FROM customers`);
  const [[i]] = await pool.query(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s, COALESCE(SUM(discount),0) d FROM invoices`);
  return {
    products: Number(p.c), totalStock: Number(p.s), stockValue: Number(p.v),
    customers: Number(c.c), invoices: Number(i.c), totalSales: Number(i.s), totalDiscount: Number(i.d)
  };
}
async function getLowStock() { await init(); const [rows] = await pool.query(`SELECT * FROM products WHERE stock <= 5 ORDER BY stock ASC`); return rows.map(mapProduct); }
async function getRecentInvoices(limit = 8) {
  await init();
  const [rows] = await pool.query(`SELECT * FROM invoices ORDER BY created_at DESC LIMIT ?`, [limit]);
  const out = [];
  for (const r of rows) {
    const [items] = await pool.query(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id`, [r.id]);
    out.push(mapInvoice(r, items));
  }
  return out;
}
async function getInvoiceCounts() {
  await init();
  const [rows] = await pool.query(`SELECT customer_id, COUNT(*) c FROM invoices GROUP BY customer_id`);
  const counts = {};
  rows.forEach(r => { counts[r.customer_id] = Number(r.c); });
  return counts;
}
async function listProductsBrief() {
  await init();
  const [rows] = await pool.query(`SELECT id, name, stock, sale_price FROM products ORDER BY name`);
  return rows.map(r => ({ id: r.id, name: r.name, stock: Number(r.stock), salePrice: Number(r.sale_price) }));
}

// فروش روزانه + تعداد فاکتور (برای نمودارها)
async function salesDaily(days = 30) {
  await init();
  const [rows] = await pool.query(`
    SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS d, COALESCE(SUM(total),0) AS total, COUNT(*) AS cnt
    FROM invoices WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
    GROUP BY d`, [days - 1]);
  const byDay = new Map(rows.map(r => [r.d, { total: Number(r.total), cnt: Number(r.cnt) }]));
  const out = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    const v = byDay.get(key) || { total: 0, cnt: 0 };
    out.push({
      key,
      label: new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short' }).format(dt),
      total: v.total, count: v.cnt
    });
  }
  return out;
}

// پرفروش‌ترین کالاها (۳۰ روز اخیر)
async function topProducts(limit = 6, days = 30) {
  await init();
  const [rows] = await pool.query(`
    SELECT ii.product_name AS name, SUM(ii.qty) AS qty, SUM(ii.line_total) AS revenue
    FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
    WHERE i.created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
    GROUP BY ii.product_name ORDER BY qty DESC LIMIT ?`, [days, limit]);
  return rows.map(r => ({ name: r.name, qty: Number(r.qty), revenue: Number(r.revenue) }));
}

// وضعیت موجودی انبار (برای نمودار)
async function stockOverview(limit = 8) {
  await init();
  const [rows] = await pool.query(`SELECT name, stock FROM products ORDER BY stock DESC LIMIT ?`, [limit]);
  return rows.map(r => ({ name: r.name, stock: Number(r.stock) }));
}

module.exports = {
  init, uid,
  listProducts, getProduct, createProduct, updateProduct, deleteProduct, listProductsBrief, stockOverview,
  listCustomers, getCustomer, createCustomer, updateCustomer, deleteCustomer, findCustomerByPhone, phoneTaken,
  listInvoices, getInvoice, createInvoice, deleteInvoice,
  getStats, getLowStock, getRecentInvoices, getInvoiceCounts, salesDaily, topProducts
};

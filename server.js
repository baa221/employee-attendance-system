const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

// Initialize default Admin and sample Employee
async function seedUsers() {
  try {
    const adminHash = await bcrypt.hash('admin123', 10);
    const empHash = await bcrypt.hash('emp123', 10);

    await pool.query(
      `INSERT INTO employees (emp_code, full_name, department, position, email, password, role)
       VALUES ($1, $2, $3, $4, $5, $6, 'admin') ON CONFLICT (emp_code) DO NOTHING`,
      ['ADMIN01', 'System Admin', 'Management', 'HR Administrator', 'admin@company.com', adminHash]
    );

    await pool.query(
      `INSERT INTO employees (emp_code, full_name, department, position, email, password, role)
       VALUES ($1, $2, $3, $4, $5, $6, 'employee') ON CONFLICT (emp_code) DO NOTHING`,
      ['EMP001', 'Abebe Kebede', 'IT', 'Software Engineer', 'abebe@company.com', empHash]
    );
  } catch (err) {
    console.error('Seed error:', err.message);
  }
}

// Login Endpoint
app.post('/api/login', async (req, res) => {
  const { emp_code, password } = req.body;
  try {
    const result = await pool.query('SELECT * FROM employees WHERE emp_code = $1', [emp_code.toUpperCase()]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid Employee ID or Password' });
    }
    const user = result.rows[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid Employee ID or Password' });
    }
    res.json({
      id: user.id,
      emp_code: user.emp_code,
      full_name: user.full_name,
      department: user.department,
      position: user.position,
      role: user.role
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all employees (Admin)
app.get('/api/employees', async (req, res) => {
  try {
    const result = await pool.query('SELECT id, emp_code, full_name, department, position, email, role FROM employees ORDER BY id ASC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add a new employee with hashed password (Admin)
app.post('/api/employees', async (req, res) => {
  const { emp_code, full_name, department, position, email, password, role } = req.body;
  try {
    const hashedPassword = await bcrypt.hash(password || 'emp123', 10);
    const result = await pool.query(
      'INSERT INTO employees (emp_code, full_name, department, position, email, password, role) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, emp_code, full_name, department, position, email, role',
      [emp_code.toUpperCase(), full_name, department, position, email, hashedPassword, role || 'employee']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete an employee (Admin)
app.delete('/api/employees/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM employees WHERE id = $1', [req.params.id]);
    res.json({ message: 'Employee deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Record or update attendance (Both Admin & Employee)
app.post('/api/attendance', async (req, res) => {
  const { employee_id, attendance_date, check_in, check_out, status, remarks } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO attendance (employee_id, attendance_date, check_in, check_out, status, remarks)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (employee_id, attendance_date)
       DO UPDATE SET check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out, status = EXCLUDED.status, remarks = EXCLUDED.remarks
       RETURNING *`,
      [employee_id, attendance_date, check_in || null, check_out || null, status, remarks]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Get attendance records (Filtered by employee_id for Employees, or all for Admin)
app.get('/api/attendance', async (req, res) => {
  const { date, employee_id } = req.query;
  try {
    let query = `
      SELECT a.*, e.emp_code, e.full_name, e.department 
      FROM attendance a 
      JOIN employees e ON a.employee_id = e.id
      WHERE 1=1
    `;
    const params = [];
    if (date) {
      params.push(date);
      query += ` AND a.attendance_date = $${params.length}`;
    }
    if (employee_id) {
      params.push(employee_id);
      query += ` AND a.employee_id = $${params.length}`;
    }
    query += ' ORDER BY a.attendance_date DESC, e.emp_code ASC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// Create Request (Employee)
app.post("/api/requests", async (req, res) => {
  const { employee_id, subject, message } = req.body;
  try {
    const result = await pool.query(
      "INSERT INTO requests (employee_id, subject, message) VALUES ($1, $2, $3) RETURNING *",
      [employee_id, subject, message]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Get Requests (Admin sees all, Employee sees own)
app.get("/api/requests", async (req, res) => {
  const { employee_id } = req.query;
  try {
    let q = "SELECT r.*, e.emp_code, e.full_name, e.department FROM requests r JOIN employees e ON r.employee_id = e.id";
    const params = [];
    if (employee_id) { q += " WHERE r.employee_id = $1"; params.push(employee_id); }
    q += " ORDER BY r.created_at DESC";
    const result = await pool.query(q, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Admin Reply to Request
app.put("/api/requests/:id", async (req, res) => {
  const { admin_reply, status } = req.body;
  try {
    const result = await pool.query(
      "UPDATE requests SET admin_reply = $1, status = $2 WHERE id = $3 RETURNING *",
      [admin_reply, status, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});


// Get Monthly Breakdown for a Specific Employee
app.get("/api/employees/:id/monthly", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT TO_CHAR(attendance_date, 'YYYY-MM') AS month,
        COUNT(CASE WHEN status = 'Present' THEN 1 END) AS present_days,
        COUNT(CASE WHEN status = 'Late' THEN 1 END) AS late_days,
        COUNT(CASE WHEN status = 'Absent' THEN 1 END) AS absent_days,
        COUNT(CASE WHEN status = 'On Leave' THEN 1 END) AS leave_days,
        COUNT(id) AS total_days
      FROM attendance
      WHERE employee_id = $1
      GROUP BY TO_CHAR(attendance_date, 'YYYY-MM')
      ORDER BY month DESC
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  await seedUsers();
  console.log(`Server running on http://localhost:${PORT}`);
});

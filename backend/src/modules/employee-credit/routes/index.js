import { Router } from "express";
import pool from "../../../config/db.js";
import { sendCreditPurchaseEmail } from "../../../utils/sendCreditEmail.js";

const router = Router();

// 1. Health Check
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    module: "M06 - Employee Canteen Credit Management",
    message: "Employee Credit API is running",
  });
});

// 2. GET: සේවකයෝ ගන්න
router.get("/employees", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        ce.employee_number AS "employee_id",
        ce.full_name AS "employee_name",
        ep.position_name AS "position",
        ce.email,
        CASE WHEN ce.is_eligible = TRUE THEN 'Eligible' ELSE 'Not Eligible' END AS eligibility,
        CASE WHEN ce.email_opt_in = TRUE THEN 'Purchase emails on' ELSE 'No emails' END AS email_pref,
        CASE WHEN ce.is_active = TRUE THEN 'Active' ELSE 'Inactive' END AS status,
        eca.available_balance AS "available_credit"
      FROM canteen_employees ce
      JOIN employee_positions ep ON ce.position_id = ep.position_id
      JOIN employee_credit_accounts eca ON ce.employee_id = eca.employee_id
      JOIN credit_periods cp ON eca.period_id = cp.period_id
      WHERE cp.status = 'OPEN'
        AND ce.is_active = TRUE
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching employees:", error);
    res.status(500).json({ error: error.message });
  }
});

// GET: තනි සේවකයෙකුගේ credit details ගන්න (POS lookup)
router.get("/employees/:employeeId", async (req, res) => {
  const { employeeId } = req.params;

  try {
    const result = await pool.query(
      `
      SELECT
        ce.employee_number AS "employee_id",
        ce.full_name AS "employee_name",
        ep.position_name AS "position",
        ce.email,
        ce.is_eligible AS "eligible",
        ce.email_opt_in AS "opt_in",
        ce.is_active AS "active",
        eca.available_balance AS "available_credit"
      FROM canteen_employees ce
      LEFT JOIN employee_positions ep ON ce.position_id = ep.position_id
      LEFT JOIN employee_credit_accounts eca ON ce.employee_id = eca.employee_id
      LEFT JOIN credit_periods cp ON eca.period_id = cp.period_id AND cp.status = 'OPEN'
      WHERE LOWER(ce.employee_number) = LOWER($1)
      ORDER BY cp.period_start DESC NULLS LAST
      LIMIT 1
      `,
      [employeeId.trim()]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        error: "Employee not found",
      });
    }

    res.status(200).json({
      success: true,
      employee: result.rows[0],
    });
  } catch (error) {
    console.error("Error fetching employee by ID:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// Soft delete employee (database එකෙන් row එක මකන්නේ නැහැ, is_active = FALSE කරනවා)
router.patch("/employees/:employeeId/soft-delete", async (req, res) => {
  const { employeeId } = req.params;

  try {
    const result = await pool.query(
      `
      UPDATE canteen_employees
      SET is_active = FALSE
      WHERE employee_number = $1
      RETURNING employee_number, full_name, is_active
      `,
      [employeeId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Employee not found" });
    }

    res.json({
      success: true,
      message: "Employee soft deleted",
      employee: result.rows[0],
    });
  } catch (error) {
    console.error("Error soft deleting employee:", error);
    res.status(500).json({ error: error.message });
  }
});

// Update employee profile, eligibility, position, email & email opt-in (FR-108, FR-134)
router.patch("/employees/:employeeId", async (req, res) => {
  const { employeeId } = req.params;
  const {
    full_name,
    position_id,
    email,
    is_eligible,
    email_opt_in,
    is_active,
  } = req.body;

  const nextName =
    full_name !== undefined ? String(full_name).trim() : null;
  const nextPositionId =
    position_id !== undefined && position_id !== null && position_id !== ""
      ? Number(position_id)
      : null;
  const nextEmail =
    email !== undefined ? (email === null ? null : String(email).trim()) : null;
  const nextEligible =
    typeof is_eligible === "boolean" ? is_eligible : null;
  const nextEmailOptIn =
    typeof email_opt_in === "boolean" ? email_opt_in : null;
  const nextActive = typeof is_active === "boolean" ? is_active : null;

  if (nextName !== null && !nextName) {
    return res.status(400).json({
      success: false,
      error: "Employee full_name cannot be empty",
    });
  }

  if (
    position_id !== undefined &&
    position_id !== null &&
    position_id !== "" &&
    (!Number.isInteger(nextPositionId) || nextPositionId <= 0)
  ) {
    return res.status(400).json({
      success: false,
      error: "Invalid position_id",
    });
  }

  try {
    if (nextPositionId !== null) {
      const posCheck = await pool.query(
        `SELECT position_id FROM employee_positions WHERE position_id = $1`,
        [nextPositionId]
      );
      if (posCheck.rowCount === 0) {
        return res.status(404).json({
          success: false,
          error: "Position not found",
        });
      }
    }

    const updated = await pool.query(
      `
      UPDATE canteen_employees
      SET
        full_name = COALESCE($1, full_name),
        position_id = COALESCE($2, position_id),
        email = CASE WHEN $3::boolean THEN $4 ELSE email END,
        is_eligible = COALESCE($5, is_eligible),
        email_opt_in = COALESCE($6, email_opt_in),
        is_active = COALESCE($7, is_active)
      WHERE LOWER(employee_number) = LOWER($8)
      RETURNING
        employee_id,
        employee_number AS "employee_id",
        full_name AS "employee_name",
        position_id,
        email,
        is_eligible,
        email_opt_in,
        is_active
      `,
      [
        nextName,
        nextPositionId,
        email !== undefined,
        nextEmail,
        nextEligible,
        nextEmailOptIn,
        nextActive,
        employeeId.trim(),
      ]
    );

    if (updated.rowCount === 0) {
      return res.status(404).json({
        success: false,
        error: "Employee not found",
      });
    }

    return res.status(200).json({
      success: true,
      employee: updated.rows[0],
    });
  } catch (error) {
    console.error("Error updating employee:", error);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// 3. POST: අලුත් සේවකයෙක් දාන්න
router.post("/employees", async (req, res) => {
  const { employee_number, full_name, position_id, email } = req.body;

  try {
    await pool.query('CALL create_new_employee($1, $2, $3, $4)', [
      employee_number, 
      full_name, 
      position_id, 
      email
    ]);
    
    res.status(201).json({ 
      success: true, 
      message: "Employee created successfully" 
    });
  } catch (error) {
    console.error("Error creating employee:", error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// 4. GET: තනතුරු ගන්න
router.get("/positions", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        position_id AS "id",
        position_name AS "name",
        monthly_credit_limit AS "limit"
      FROM employee_positions
      WHERE is_active = TRUE
      ORDER BY position_id
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching positions:", error);
    res.status(500).json({ error: error.message });
  }
});

// 4b. POST: අලුත් job position එකක් සාදන්න (FR-109, FR-110)
router.post("/positions", async (req, res) => {
  const { position_name, name, monthly_credit_limit, limit } = req.body;
  const posName = (position_name || name || "").trim();
  const creditLimit = Number(monthly_credit_limit ?? limit);

  if (!posName) {
    return res.status(400).json({ success: false, error: "Position name is required" });
  }
  if (!Number.isFinite(creditLimit) || creditLimit < 0) {
    return res.status(400).json({
      success: false,
      error: "Valid non-negative monthly credit limit is required",
    });
  }

  try {
    const inserted = await pool.query(
      `
      INSERT INTO employee_positions (position_name, monthly_credit_limit, is_active)
      VALUES ($1, $2, TRUE)
      RETURNING
        position_id AS "id",
        position_name AS "name",
        monthly_credit_limit AS "limit",
        is_active
      `,
      [posName, creditLimit]
    );

    res.status(201).json({
      success: true,
      position: inserted.rows[0],
    });
  } catch (error) {
    console.error("Error creating position:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4c. PATCH: Job position name / monthly credit limit / active status update කරන්න (FR-109, FR-110)
router.patch("/positions/:positionId", async (req, res) => {
  const positionId = Number(req.params.positionId);
  if (!Number.isInteger(positionId) || positionId <= 0) {
    return res.status(400).json({ success: false, error: "Invalid positionId" });
  }

  const { position_name, name, monthly_credit_limit, limit, is_active } = req.body;
  const nextName =
    position_name !== undefined || name !== undefined
      ? String(position_name ?? name).trim()
      : null;
  const rawLimit = monthly_credit_limit !== undefined ? monthly_credit_limit : limit;
  const nextLimit = rawLimit !== undefined ? Number(rawLimit) : null;

  if (nextName !== null && !nextName) {
    return res.status(400).json({ success: false, error: "Position name cannot be empty" });
  }
  if (nextLimit !== null && (!Number.isFinite(nextLimit) || nextLimit < 0)) {
    return res.status(400).json({
      success: false,
      error: "Valid non-negative monthly credit limit is required",
    });
  }

  try {
    const updated = await pool.query(
      `
      UPDATE employee_positions
      SET
        position_name = COALESCE($1, position_name),
        monthly_credit_limit = COALESCE($2, monthly_credit_limit),
        is_active = COALESCE($3, is_active)
      WHERE position_id = $4
      RETURNING
        position_id AS "id",
        position_name AS "name",
        monthly_credit_limit AS "limit",
        is_active
      `,
      [nextName, nextLimit, typeof is_active === "boolean" ? is_active : null, positionId]
    );

    if (updated.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Position not found" });
    }

    res.status(200).json({
      success: true,
      position: updated.rows[0],
    });
  } catch (error) {
    console.error("Error updating position:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5. GET: මාසික කාල සීමාවන් ගන්න (FR-111)
router.get("/periods", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        period_id AS "id",
        period_start AS "start",
        period_end AS "end",
        status AS "status",
        COALESCE(carry_forward_enabled, FALSE) AS "carry_forward_enabled",
        (SELECT COALESCE(SUM(allocated_limit), 0) FROM employee_credit_accounts WHERE period_id = cp.period_id) AS "allocated",
        (SELECT COALESCE(SUM(used_amount), 0) FROM employee_credit_accounts WHERE period_id = cp.period_id) AS "used",
        (SELECT COUNT(*) FROM employee_credit_accounts WHERE period_id = cp.period_id) AS "employee_count"
      FROM credit_periods cp
      ORDER BY period_start DESC
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching periods:", error);
    res.status(500).json({ error: error.message });
  }
});

// 5b. POST: අලුත් මාසික credit period එකක් සාදන්න (FR-111, FR-142)
router.post("/periods", async (req, res) => {
  const { period_start, period_end, status, carry_forward_enabled } = req.body;

  if (!period_start || !period_end) {
    return res.status(400).json({
      success: false,
      error: "period_start and period_end are required",
    });
  }

  const normalizedStatus = status ? String(status).toUpperCase() : "OPEN";
  if (!["OPEN", "CLOSED"].includes(normalizedStatus)) {
    return res.status(400).json({
      success: false,
      error: "Invalid status. Use OPEN or CLOSED",
    });
  }

  try {
    const inserted = await pool.query(
      `
      INSERT INTO credit_periods (period_start, period_end, status, carry_forward_enabled)
      VALUES ($1, $2, $3, $4)
      RETURNING
        period_id AS "id",
        period_start AS "start",
        period_end AS "end",
        status,
        COALESCE(carry_forward_enabled, FALSE) AS "carry_forward_enabled"
      `,
      [
        period_start,
        period_end,
        normalizedStatus,
        Boolean(carry_forward_enabled),
      ]
    );

    res.status(201).json({
      success: true,
      period: inserted.rows[0],
    });
  } catch (error) {
    console.error("Error creating period:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 6. GET: Ledger එකට සේවකයෝ ඔක්කොම (canteen_employees table එකෙන්)
router.get("/ledger-employees", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        ce.employee_number,
        ce.full_name,
        ep.position_name,
        ce.is_eligible,
        ce.is_active
      FROM canteen_employees ce
      LEFT JOIN employee_positions ep ON ep.position_id = ce.position_id
      ORDER BY ce.employee_number
    `);
    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching ledger employees:", error);
    res.status(500).json({ error: error.message });
  }
});

// 7. GET: Credit Ledger transactions
router.get("/credit-ledger", async (req, res) => {
  try {
    const { period, employee, position } = req.query;

    const conditions = [];
    const values = [];

    // CHANGED: period filter now uses period_id (credit_periods) instead of transaction month
    if (period && period !== "all") {
      values.push(Number(period));
      conditions.push(`eca.period_id = $${values.length}`);
    }

    if (employee && employee !== "all") {
      values.push(employee);
      conditions.push(`ce.employee_number = $${values.length}`);
    }

    if (position && position !== "all") {
      values.push(position.trim());
      conditions.push(`TRIM(LOWER(ep.position_name)) = LOWER($${values.length})`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        ct.credit_transaction_id AS "ledger_id",
        eca.period_id AS "period_id", -- CHANGED: added
        ce.employee_number AS "employee_id",
        ce.full_name AS "employee_name",
        ep.position_name AS "position",
        ct.transaction_time AS "date",
        ct.transaction_type AS "type",
        CASE
          WHEN ct.sale_id IS NOT NULL THEN 'SALE-' || ct.sale_id::text
          WHEN ct.void_id IS NOT NULL THEN 'VOID-' || ct.void_id::text
          ELSE NULL
        END AS "sale_reference",
        CASE
          WHEN ct.amount_change < 0 THEN ABS(ct.amount_change)
          ELSE 0
        END AS "debit",
        CASE
          WHEN ct.amount_change > 0 THEN ct.amount_change
          ELSE 0
        END AS "credit_restoration",
        eca.available_balance AS "remaining_balance"
      FROM credit_transactions ct
      JOIN employee_credit_accounts eca ON eca.credit_account_id = ct.credit_account_id
      JOIN canteen_employees ce ON ce.employee_id = eca.employee_id
      LEFT JOIN employee_positions ep ON ep.position_id = ce.position_id
      ${whereClause}
      ORDER BY ct.transaction_time DESC
      `,
      values
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching credit ledger:", error);
    res.status(500).json({ error: error.message });
  }
});


// 8. POST: POS Employee Credit checkout - deduct balance & record ledger transaction
router.post("/pos-checkout", async (req, res) => {
  const { employee_id, amount, items, sale_reference, saleReference, receipt_no } = req.body;
  const numericAmount = Number(amount);

  if (!employee_id || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({
      success: false,
      error: "Valid employee_id and positive amount are required",
    });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const empRes = await client.query(
      `
      SELECT
        ce.employee_id,
        ce.employee_number,
        ce.full_name,
        ce.email,
        ce.is_active,
        ce.is_eligible,
        ce.email_opt_in,
        eca.credit_account_id,
        eca.available_balance,
        eca.used_amount,
        cp.status AS "period_status"
      FROM canteen_employees ce
      JOIN employee_credit_accounts eca ON ce.employee_id = eca.employee_id
      JOIN credit_periods cp ON eca.period_id = cp.period_id
      WHERE LOWER(ce.employee_number) = LOWER($1)
      ORDER BY cp.period_start DESC
      LIMIT 1
      FOR UPDATE OF ce, eca
      `,
      [employee_id.trim()]
    );

    if (empRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        error: "Active credit account not found for employee",
      });
    }

    const emp = empRes.rows[0];
    if (String(emp.period_status).toUpperCase() === "CLOSED") {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        error: "Cannot process credit deduction for a closed credit period",
      });
    }
    if (!emp.is_active) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: "Employee is inactive" });
    }
    if (!emp.is_eligible) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: "Employee is not eligible for credit" });
    }

    const currentBalance = Number(emp.available_balance);
    if (currentBalance < numericAmount) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        error: `Insufficient credit balance. Available: ${currentBalance}`,
      });
    }

    const nextBalance = currentBalance - numericAmount;
    const nextUsed = Number(emp.used_amount) + numericAmount;

    await client.query(
      `
      UPDATE employee_credit_accounts
      SET available_balance = $1,
          used_amount = $2
      WHERE credit_account_id = $3
      `,
      [nextBalance, nextUsed, emp.credit_account_id]
    );

    const ledgerRes = await client.query(
      `
      INSERT INTO credit_transactions (
        credit_account_id,
        transaction_time,
        transaction_type,
        amount_change
      )
      VALUES ($1, NOW(), 'PURCHASE', $2)
      RETURNING credit_transaction_id AS "ledger_id", transaction_time AS "date"
      `,
      [emp.credit_account_id, -numericAmount]
    );

    await client.query("COMMIT");

    const saleRef =
      sale_reference ||
      saleReference ||
      receipt_no ||
      `LEDGER-${ledgerRes.rows[0].ledger_id}`;

    const numericSaleId =
      req.body.sale_id && Number.isInteger(Number(req.body.sale_id))
        ? Number(req.body.sale_id)
        : null;

    let emailStatus = "SKIPPED";
    if (emp.email_opt_in && emp.email) {
      try {
        await sendCreditPurchaseEmail({
          to: emp.email,
          employeeName: emp.full_name,
          employeeId: emp.employee_number,
          saleReference: saleRef,
          items: Array.isArray(items) ? items : [],
          deductedAmount: numericAmount,
          remainingBalance: nextBalance,
        });
        emailStatus = "SENT";

        await pool.query(
          `
          INSERT INTO email_delivery_logs (
            employee_id,
            sale_id,
            recipient_email,
            email_type,
            delivery_status,
            attempt_count,
            last_attempt_at,
            sent_at,
            error_message
          )
          VALUES ($1, $2, $3, 'PURCHASE_CONFIRMATION', 'SUCCESS', 1, NOW(), NOW(), NULL)
          `,
          [emp.employee_id, numericSaleId, emp.email]
        );
      } catch (mailErr) {
        emailStatus = "FAILED";
        console.error("Receipt email failed (sale remains committed):", mailErr.message);

        try {
          await pool.query(
            `
            INSERT INTO email_delivery_logs (
              employee_id,
              sale_id,
              recipient_email,
              email_type,
              delivery_status,
              attempt_count,
              last_attempt_at,
              sent_at,
              error_message
            )
            VALUES ($1, $2, $3, 'PURCHASE_CONFIRMATION', 'FAILED', 1, NOW(), NULL, $4)
            `,
            [emp.employee_id, numericSaleId, emp.email, mailErr.message]
          );
        } catch (logErr) {
          console.error("Error writing email_delivery_logs:", logErr.message);
        }
      }
    }

    res.status(200).json({
      success: true,
      employee_id: emp.employee_number,
      available_credit: nextBalance,
      email_queued: Boolean(emp.email_opt_in),
      email_status: emailStatus,
      sale_reference: saleRef,
      ledger_entry: ledgerRes.rows[0],
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error processing POS credit checkout:", error);
    res.status(500).json({ success: false, error: error.message });
  } finally {
    client.release();
  }
});

// 9. POST: Allocate monthly credit for an OPEN period (FR-112, FR-114, FR-142, FR-143)
router.post("/periods/:periodId/allocate", async (req, res) => {
  const periodId = Number(req.params.periodId);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const periodRes = await client.query(
      `SELECT period_id, status, COALESCE(carry_forward_enabled, FALSE) AS carry_forward_enabled
       FROM credit_periods WHERE period_id = $1 FOR UPDATE`,
      [periodId]
    );

    if (periodRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, error: "Period not found" });
    }

    if (String(periodRes.rows[0].status).toUpperCase() !== "OPEN") {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: "Period is not OPEN" });
    }

    const candidates = await client.query(
      `SELECT ce.employee_id, ep.monthly_credit_limit
       FROM canteen_employees ce
       JOIN employee_positions ep ON ep.position_id = ce.position_id
       WHERE ce.is_active = TRUE AND ce.is_eligible = TRUE AND ep.is_active = TRUE`
    );

    let allocatedCount = 0;
    let skippedCount = 0;

    for (const emp of candidates.rows) {
      const amount = Number(emp.monthly_credit_limit || 0);
      const inserted = await client.query(
        `INSERT INTO employee_credit_accounts
           (employee_id, period_id, allocated_limit, used_amount, available_balance)
         VALUES ($1, $2, $3, 0, $3)
         ON CONFLICT (employee_id, period_id) DO NOTHING
         RETURNING credit_account_id`,
        [emp.employee_id, periodId, amount]
      );

      if (inserted.rowCount > 0) {
        allocatedCount += 1;
        await client.query(
          `INSERT INTO credit_transactions
             (credit_account_id, transaction_time, transaction_type, amount_change)
           VALUES ($1, NOW(), 'ALLOCATION', $2)`,
          [inserted.rows[0].credit_account_id, amount]
        );
      } else {
        skippedCount += 1;
      }
    }

    await client.query("COMMIT");
    res.status(200).json({
      success: true,
      period_id: periodId,
      allocated_count: allocatedCount,
      skipped_duplicate_count: skippedCount,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    res.status(500).json({ success: false, error: err.message });
  } finally {
    client.release();
  }
});

// 10. PATCH: Close a monthly credit period (FR-144, preserves history FR-115)
router.patch("/periods/:periodId/close", async (req, res) => {
  const periodId = Number(req.params.periodId);

  try {
    const existing = await pool.query(
      `SELECT period_id, period_start, period_end, status
       FROM credit_periods
       WHERE period_id = $1`,
      [periodId]
    );

    if (existing.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Period not found" });
    }

    if (String(existing.rows[0].status).toUpperCase() === "CLOSED") {
      return res.status(409).json({
        success: false,
        error: "Period is already closed",
        period: existing.rows[0],
      });
    }

    const updated = await pool.query(
      `UPDATE credit_periods
       SET status = 'CLOSED'
       WHERE period_id = $1
       RETURNING period_id, period_start, period_end, status`,
      [periodId]
    );

    res.status(200).json({ success: true, period: updated.rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 11. POST: Restore employee credit on sale void (FR-122, FR-123)
router.post("/credits/restore", async (req, res) => {
  const { sale_id, sale_payment_id, void_id, amount } = req.body;

  if (!sale_id && !sale_payment_id) {
    return res.status(400).json({
      success: false,
      message: "sale_id or sale_payment_id is required",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Prevent duplicate restoration for the same void_id or sale_id
    const existingRestore = await client.query(
      `
      SELECT credit_transaction_id, credit_account_id, amount_change
      FROM credit_transactions
      WHERE transaction_type = 'RESTORATION'
        AND (
          ($1::int IS NOT NULL AND void_id = $1::int)
          OR ($2::int IS NOT NULL AND sale_id = $2::int)
          OR ($3::int IS NOT NULL AND sale_payment_id = $3::int)
        )
      FOR UPDATE
      `,
      [void_id ?? null, sale_id ?? null, sale_payment_id ?? null]
    );

    if (existingRestore.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        success: false,
        message: "Credit has already been restored for this void/sale",
        restoration: existingRestore.rows[0],
      });
    }

    // Find original PURCHASE transaction
    const purchaseRes = await client.query(
      `
      SELECT credit_transaction_id, credit_account_id, sale_id, sale_payment_id, amount_change
      FROM credit_transactions
      WHERE transaction_type = 'PURCHASE'
        AND (
          ($1::int IS NOT NULL AND sale_id = $1::int)
          OR ($2::int IS NOT NULL AND sale_payment_id = $2::int)
        )
      ORDER BY credit_transaction_id DESC
      LIMIT 1
      `,
      [sale_id ?? null, sale_payment_id ?? null]
    );

    if (purchaseRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Original PURCHASE credit transaction not found",
      });
    }

    const originalTx = purchaseRes.rows[0];
    const restoreAmount =
      amount !== undefined && amount !== null
        ? Number(amount)
        : Math.abs(Number(originalTx.amount_change));

    if (!Number.isFinite(restoreAmount) || restoreAmount <= 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Invalid restoration amount",
      });
    }

    // Lock and update employee_credit_accounts
    const accountRes = await client.query(
      `
      SELECT credit_account_id, allocated_limit, used_amount, available_balance
      FROM employee_credit_accounts
      WHERE credit_account_id = $1
      FOR UPDATE
      `,
      [originalTx.credit_account_id]
    );

    if (accountRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Employee credit account not found",
      });
    }

    const acc = accountRes.rows[0];
    const newUsedAmount = Math.max(0, Number(acc.used_amount) - restoreAmount);
    const newAvailableBalance = Math.min(
      Number(acc.allocated_limit),
      Number(acc.available_balance) + restoreAmount
    );

    const updatedAccountRes = await client.query(
      `
      UPDATE employee_credit_accounts
      SET used_amount = $1,
          available_balance = $2
      WHERE credit_account_id = $3
      RETURNING *
      `,
      [newUsedAmount, newAvailableBalance, acc.credit_account_id]
    );

    // Insert RESTORATION ledger transaction
    const ledgerRes = await client.query(
      `
      INSERT INTO credit_transactions (
        credit_account_id,
        sale_id,
        sale_payment_id,
        void_id,
        transaction_type,
        amount_change,
        transaction_time
      )
      VALUES ($1, $2, $3, $4, 'RESTORATION', $5, NOW())
      RETURNING *
      `,
      [
        acc.credit_account_id,
        originalTx.sale_id ?? sale_id ?? null,
        originalTx.sale_payment_id ?? sale_payment_id ?? null,
        void_id ?? null,
        restoreAmount,
      ]
    );

    await client.query("COMMIT");

    return res.status(200).json({
      success: true,
      restored_amount: restoreAmount,
      account: updatedAccountRes.rows[0],
      transaction: ledgerRes.rows[0],
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Credit restoration failed:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to restore employee credit",
    });
  } finally {
    client.release();
  }
});

// 12. FR-125: Monthly employee-wise credit allocation and usage report
router.get("/reports/employee-usage", async (req, res) => {
  try {
    const { period, period_id, employee, position } = req.query;
    const conditions = [];
    const values = [];

    if (period_id && Number.isInteger(Number(period_id)) && Number(period_id) > 0) {
      values.push(Number(period_id));
      conditions.push(`eca.period_id = $${values.length}`);
    } else if (period && period !== "all") {
      values.push(String(period).trim());
      conditions.push(`TO_CHAR(cp.period_start, 'YYYY-MM') = $${values.length}`);
    }

    if (employee && employee !== "all") {
      values.push(`%${String(employee).trim()}%`);
      conditions.push(
        `(LOWER(ce.employee_number) LIKE LOWER($${values.length}) OR LOWER(ce.full_name) LIKE LOWER($${values.length}))`
      );
    }

    if (position && position !== "all") {
      values.push(String(position).trim());
      conditions.push(`TRIM(LOWER(ep.position_name)) = LOWER($${values.length})`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        eca.credit_account_id,
        cp.period_id,
        TO_CHAR(cp.period_start, 'YYYY-MM') AS "period_month",
        cp.period_start,
        cp.period_end,
        cp.status AS "period_status",
        ce.employee_number AS "employee_id",
        ce.full_name AS "employee_name",
        COALESCE(ep.position_name, 'Unassigned') AS "position",
        ce.is_eligible,
        ce.is_active,
        eca.allocated_limit,
        eca.used_amount,
        eca.available_balance,
        COALESCE(tx_stats.purchase_count, 0)::int AS "purchase_count",
        COALESCE(tx_stats.restoration_count, 0)::int AS "restoration_count"
      FROM employee_credit_accounts eca
      JOIN canteen_employees ce ON ce.employee_id = eca.employee_id
      JOIN credit_periods cp ON cp.period_id = eca.period_id
      LEFT JOIN employee_positions ep ON ep.position_id = ce.position_id
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*) FILTER (WHERE ct.transaction_type = 'PURCHASE') AS purchase_count,
          COUNT(*) FILTER (WHERE ct.transaction_type = 'RESTORATION') AS restoration_count
        FROM credit_transactions ct
        WHERE ct.credit_account_id = eca.credit_account_id
      ) tx_stats ON TRUE
      ${whereClause}
      ORDER BY cp.period_start DESC, ce.employee_number ASC
      `,
      values
    );

    const totals = result.rows.reduce(
      (acc, row) => {
        acc.employee_count += 1;
        acc.total_allocated += Number(row.allocated_limit || 0);
        acc.total_used += Number(row.used_amount || 0);
        acc.total_available += Number(row.available_balance || 0);
        return acc;
      },
      {
        employee_count: 0,
        total_allocated: 0,
        total_used: 0,
        total_available: 0,
      }
    );

    res.status(200).json({
      success: true,
      rows: result.rows,
      totals,
    });
  } catch (error) {
    console.error("Error generating employee usage report:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 13a. FR-126: Position-wise credit summary report
router.get("/reports/position-summary", async (req, res) => {
  try {
    const { period, period_id } = req.query;
    const conditions = [];
    const values = [];

    if (period_id && Number.isInteger(Number(period_id)) && Number(period_id) > 0) {
      values.push(Number(period_id));
      conditions.push(`eca.period_id = $${values.length}`);
    } else if (period && period !== "all") {
      values.push(String(period).trim());
      conditions.push(`TO_CHAR(cp.period_start, 'YYYY-MM') = $${values.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        ep.position_id,
        COALESCE(ep.position_name, 'Unassigned') AS "position",
        COALESCE(ep.monthly_credit_limit, 0) AS "monthly_limit",
        COUNT(DISTINCT eca.employee_id)::int AS "employee_count",
        COALESCE(SUM(eca.allocated_limit), 0) AS "total_allocated",
        COALESCE(SUM(eca.used_amount), 0) AS "total_used",
        COALESCE(SUM(eca.available_balance), 0) AS "total_available"
      FROM employee_credit_accounts eca
      JOIN canteen_employees ce ON ce.employee_id = eca.employee_id
      JOIN credit_periods cp ON cp.period_id = eca.period_id
      LEFT JOIN employee_positions ep ON ep.position_id = ce.position_id
      ${whereClause}
      GROUP BY ep.position_id, ep.position_name, ep.monthly_credit_limit
      ORDER BY ep.position_id ASC NULLS LAST
      `,
      values
    );

    res.status(200).json({
      success: true,
      rows: result.rows,
    });
  } catch (error) {
    console.error("Error generating position summary report:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 13b. FR-126: Period-wise credit summary report
router.get("/reports/period-summary", async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT
        cp.period_id,
        TO_CHAR(cp.period_start, 'YYYY-MM') AS "period_month",
        cp.period_start,
        cp.period_end,
        cp.status,
        COALESCE(cp.carry_forward_enabled, FALSE) AS "carry_forward_enabled",
        COUNT(eca.credit_account_id)::int AS "employee_count",
        COALESCE(SUM(eca.allocated_limit), 0) AS "total_allocated",
        COALESCE(SUM(eca.used_amount), 0) AS "total_used",
        COALESCE(SUM(eca.available_balance), 0) AS "total_available"
      FROM credit_periods cp
      LEFT JOIN employee_credit_accounts eca ON eca.period_id = cp.period_id
      GROUP BY
        cp.period_id,
        cp.period_start,
        cp.period_end,
        cp.status,
        cp.carry_forward_enabled
      ORDER BY cp.period_start DESC
      `
    );

    res.status(200).json({
      success: true,
      rows: result.rows,
    });
  } catch (error) {
    console.error("Error generating period summary report:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 14. FR-127: External salary deduction reconciliation report & CSV export
router.get("/reports/payroll-reconciliation", async (req, res) => {
  try {
    const { period, period_id, position, format } = req.query;
    const conditions = [];
    const values = [];

    if (period_id && Number.isInteger(Number(period_id)) && Number(period_id) > 0) {
      values.push(Number(period_id));
      conditions.push(`eca.period_id = $${values.length}`);
    } else if (period && period !== "all") {
      values.push(String(period).trim());
      conditions.push(`TO_CHAR(cp.period_start, 'YYYY-MM') = $${values.length}`);
    }

    if (position && position !== "all") {
      values.push(String(position).trim());
      conditions.push(`TRIM(LOWER(ep.position_name)) = LOWER($${values.length})`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        ce.employee_number AS "employee_id",
        ce.full_name AS "employee_name",
        COALESCE(ep.position_name, 'Unassigned') AS "position",
        TO_CHAR(cp.period_start, 'YYYY-MM') AS "period_month",
        cp.status AS "period_status",
        eca.allocated_limit AS "allocated_credit",
        eca.used_amount AS "payroll_deduction_amount",
        eca.available_balance AS "unused_credit_balance",
        CASE
          WHEN cp.status = 'CLOSED' THEN 'FINAL_FOR_PAYROLL'
          ELSE 'PROVISIONAL_OPEN_PERIOD'
        END AS "reconciliation_status"
      FROM employee_credit_accounts eca
      JOIN canteen_employees ce ON ce.employee_id = eca.employee_id
      JOIN credit_periods cp ON cp.period_id = eca.period_id
      LEFT JOIN employee_positions ep ON ep.position_id = ce.position_id
      ${whereClause}
      ORDER BY cp.period_start DESC, ce.employee_number ASC
      `,
      values
    );

    if (String(format).toLowerCase() === "csv") {
      const headers = [
        "employee_id",
        "employee_name",
        "position",
        "period_month",
        "period_status",
        "allocated_credit",
        "payroll_deduction_amount",
        "unused_credit_balance",
        "reconciliation_status",
      ];

      const escapeCsv = (val) => {
        const str = val === null || val === undefined ? "" : String(val);
        return `"${str.replace(/"/g, '""')}"`;
      };

      const csvLines = [
        headers.join(","),
        ...result.rows.map((row) =>
          headers.map((h) => escapeCsv(row[h])).join(",")
        ),
      ];

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="payroll-reconciliation-${period || period_id || "all"}.csv"`
      );
      return res.status(200).send(csvLines.join("\n"));
    }

    const summary = result.rows.reduce(
      (acc, row) => {
        acc.employee_count += 1;
        acc.total_allocated_credit += Number(row.allocated_credit || 0);
        acc.total_payroll_deduction += Number(row.payroll_deduction_amount || 0);
        acc.total_unused_credit += Number(row.unused_credit_balance || 0);
        return acc;
      },
      {
        employee_count: 0,
        total_allocated_credit: 0,
        total_payroll_deduction: 0,
        total_unused_credit: 0,
      }
    );

    return res.status(200).json({
      success: true,
      rows: result.rows,
      summary,
    });
  } catch (error) {
    console.error("Error generating payroll reconciliation report:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
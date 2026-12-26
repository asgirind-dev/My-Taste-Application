import "dotenv/config";
import nodemailer from "nodemailer";

const port = Number(process.env.SMTP_PORT || 465);
const smtpPass = (process.env.SMTP_PASS || "").replace(/\s+/g, "");

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port,
  secure: port === 465,
  requireTLS: port !== 465,
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
  auth: {
    user: process.env.SMTP_USER,
    pass: smtpPass,
  },
});

export async function sendCreditPurchaseEmail({
  to,
  employeeName,
  employeeId,
  saleReference,
  items = [],
  deductedAmount,
  remainingBalance,
}) {
  if (!to) {
    throw new Error("Employee email address is missing");
  }
  if (!process.env.SMTP_USER || !smtpPass) {
    throw new Error("SMTP credentials are not configured in .env");
  }

  const itemsHtml =
    Array.isArray(items) && items.length > 0
      ? items
          .map((item) => {
            const name = item.name || item.item_name || "Item";
            const qty = Number(item.qty || item.quantity || 1);
            const price = Number(item.price || item.unit_price || 0);
            const lineTotal = price > 0 ? (price * qty).toFixed(2) : null;
            return `<li>${name} x ${qty}${lineTotal ? ` — Rs. ${lineTotal}` : ""}</li>`;
          })
          .join("")
      : "<li>Canteen POS Credit Purchase</li>";

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: auto; border: 1px solid #E5E5E7; border-radius: 10px; padding: 20px;">
      <h2 style="color: #D32F2F; margin-top: 0;">MY TASTE — Credit Purchase Receipt</h2>
      <p>Hi <strong>${employeeName}</strong> (${employeeId}),</p>
      <p>Your canteen credit purchase has been completed.</p>
      <p><strong>Sale Reference:</strong> ${saleReference}</p>
      <p><strong>Items:</strong></p>
      <ul>${itemsHtml}</ul>
      <hr style="border: none; border-top: 1px solid #F0F0F1; margin: 16px 0;" />
      <p><strong>Credit Used:</strong> Rs. ${Number(deductedAmount).toFixed(2)}</p>
      <p><strong>Remaining Balance:</strong> Rs. ${Number(remainingBalance).toFixed(2)}</p>
    </div>
  `;

  return transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: `Credit Receipt (${saleReference}): Rs. ${Number(deductedAmount).toFixed(2)} used`,
    html,
  });
}
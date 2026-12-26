export function validateLocationQuery(req, res, next) {
  const { locationId } = req.query;

  if (locationId !== undefined) {
    const parsed = Number(locationId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid locationId query parameter",
      });
    }
  }

  next();
}

export function validateCreateSale(req, res, next) {
  const { locationId, cashierId, paymentMethod, items } = req.body || {};

  if (locationId !== undefined && (!Number.isInteger(Number(locationId)) || Number(locationId) <= 0)) {
    return res.status(400).json({
      success: false,
      error: "Valid locationId is required",
    });
  }

  if (cashierId !== undefined && (!Number.isInteger(Number(cashierId)) || Number(cashierId) <= 0)) {
    return res.status(400).json({
      success: false,
      error: "Valid cashierId is required",
    });
  }

  const allowedPayments = [
    "Cash",
    "External Card",
    "Employee Credit",
    "CASH",
    "CARD",
    "EMPLOYEE_CREDIT",
  ];
  if (paymentMethod !== undefined && !allowedPayments.includes(paymentMethod)) {
    return res.status(400).json({
      success: false,
      error: "Unsupported paymentMethod",
    });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      success: false,
      error: "Cart items must be a non-empty array",
    });
  }

  for (const item of items) {
    const itemId = Number(item?.itemId);
    const quantity = Number(item?.quantity);
    const unitPrice = Number(item?.unitPrice);

    if (!Number.isInteger(itemId) || itemId <= 0) {
      return res.status(400).json({
        success: false,
        error: "Each cart item must have a valid itemId",
      });
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({
        success: false,
        error: "Each cart item quantity must be greater than 0",
      });
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return res.status(400).json({
        success: false,
        error: "Each cart item unitPrice must be 0 or greater",
      });
    }
  }

  next();
}
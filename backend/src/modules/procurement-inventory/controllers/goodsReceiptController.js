import { respond } from "./supplierController.js";
import * as service from "../services/goodsReceiptService.js";
import * as repository from "../repositories/goodsReceiptRepository.js";
import { purchaseId } from "../validators/purchaseValidator.js";
import { receiptFilters } from "../validators/goodsReceiptValidator.js";

const warehouse = (req) => req.purchaseWarehouse.location_id;
export const list = respond((req) => repository.list(warehouse(req), receiptFilters(req.query)));
export const stats = respond((req) => repository.stats(warehouse(req)));
export const orders = respond((req) => repository.orders(warehouse(req)));
export const order = respond((req) => service.receivable(warehouse(req), purchaseId(req.params.id)));
export const history = respond((req) => repository.details(warehouse(req), { purchase: purchaseId(req.params.id) }));
export const detail = respond((req) => service.detail(warehouse(req), purchaseId(req.params.id)));
export const confirm = respond((req) => service.confirm(warehouse(req), req.user.user_id, req.body), { status: 201 });

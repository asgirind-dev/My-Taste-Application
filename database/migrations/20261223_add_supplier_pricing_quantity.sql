-- Requires 20261221_add_supplier_item_unit_cost.sql. Existing prices cover one unit.
BEGIN;

ALTER TABLE public.supplier_items
    ADD COLUMN pricing_quantity numeric(14,2) NOT NULL DEFAULT 1,
    ADD CONSTRAINT chk_supplier_items_pricing_quantity
        CHECK (pricing_quantity > 0 AND pricing_quantity <> 'NaN'::numeric);

COMMIT;

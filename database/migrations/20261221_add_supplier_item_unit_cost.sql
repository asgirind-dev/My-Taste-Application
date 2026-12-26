-- Apply once after 20261210_create_supplier_items.sql on databases without pricing.
BEGIN;

ALTER TABLE public.supplier_items
    ADD COLUMN unit_cost numeric(14,2),
    ADD CONSTRAINT chk_supplier_items_unit_cost CHECK (unit_cost >= 0);

COMMIT;

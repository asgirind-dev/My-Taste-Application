-- Requires the shared purchasing schema. Verify purchase_items_check before applying.
BEGIN;

-- Fail closed if a different constraint uses the same name.
LOCK TABLE public.purchase_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.purchase_items'::regclass
          AND conname = 'purchase_items_check'
          AND pg_get_constraintdef(oid) = 'CHECK ((line_total = round((quantity * unit_cost), 2)))'
    ) THEN
        RAISE EXCEPTION 'Unexpected purchase_items calculation constraint. Review the target schema.';
    END IF;
END;
$$;

-- Round positive rational amounts directly to cents. Ordinary numeric division
-- can itself round a value just below a half-cent up to the tie.
CREATE FUNCTION public.purchase_line_total(qty numeric, price numeric, basis numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT div(200 * qty * price + basis, 2 * NULLIF(basis, 0)) * 0.01
$$;

ALTER TABLE public.purchase_items
    ADD COLUMN pricing_quantity numeric(14,2) NOT NULL DEFAULT 1,
    ADD CONSTRAINT chk_purchase_items_pricing_quantity
        CHECK (pricing_quantity > 0 AND pricing_quantity <> 'NaN'::numeric),
    DROP CONSTRAINT purchase_items_check,
    ADD CONSTRAINT chk_purchase_items_line_total
        CHECK (line_total = public.purchase_line_total(quantity, unit_cost, pricing_quantity));

COMMIT;

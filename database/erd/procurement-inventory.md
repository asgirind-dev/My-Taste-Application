# Procurement and Inventory ERD

## Supplier and Item Master

```mermaid
erDiagram
    SUPPLIERS ||--o{ SUPPLIER_ITEMS : supplies
    ITEMS ||--o{ SUPPLIER_ITEMS : "is supplied through"
    ITEM_CATEGORIES ||--o{ ITEMS : categorizes
    UNITS ||--o{ ITEMS : measures
    ITEMS ||--o{ STOCK_THRESHOLDS : has
    LOCATIONS ||--o{ STOCK_THRESHOLDS : configures

    SUPPLIERS {
        integer supplier_id PK
        varchar supplier_name
        varchar contact_number
        varchar email
        text address
        boolean is_active
    }
    SUPPLIER_ITEMS {
        integer supplier_item_id PK
        integer supplier_id FK "unique with item_id"
        integer item_id FK "unique with supplier_id"
        numeric pricing_quantity "positive NUMERIC(14,2), default 1"
        numeric unit_cost "nullable NUMERIC(14,2), LKR for pricing_quantity"
        text item_description "nullable, max 500 characters"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    ITEMS {
        integer item_id PK
        integer category_id FK
        integer unit_id FK
        varchar item_code UK
        varchar item_name
        varchar item_type
        boolean is_active
    }
    ITEM_CATEGORIES {
        integer category_id PK
        varchar category_name
    }
    UNITS {
        integer unit_id PK
        varchar unit_name
        varchar abbreviation UK
    }
    STOCK_THRESHOLDS {
        integer threshold_id PK
        integer location_id FK
        integer item_id FK
        numeric minimum_quantity
    }
    LOCATIONS {
        integer location_id PK
        varchar location_code UK
        varchar location_name
        varchar location_type
        boolean is_active
    }
```

`supplier_items.unit_cost` is the current nonnegative price for `supplier_items.pricing_quantity` in the Item Master unit. Null means unconfigured and zero means free. `purchase_items.unit_cost` records the actual purchase cost independently.

Both mapping foreign keys restrict parent deletion. A composite unique index covers supplier-to-item lookups. The separate `item_id` index supports item-to-supplier lookups.

## Stock Purchasing and receiving relationships

```mermaid
erDiagram
    SUPPLIERS ||--o{ PURCHASES : supplies
    LOCATIONS ||--o{ PURCHASES : "is the purchasing warehouse"
    USERS ||--o{ PURCHASES : records
    PURCHASES ||--o{ PURCHASE_ITEMS : includes
    ITEMS ||--o{ PURCHASE_ITEMS : identifies
    PURCHASES ||--o{ GOODS_RECEIPTS : "is received through"
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_ITEMS : includes
    PURCHASE_ITEMS ||--o{ GOODS_RECEIPT_ITEMS : "is received against"
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_REJECTIONS : records
    PURCHASE_ITEMS ||--o{ GOODS_RECEIPT_REJECTIONS : "identifies rejected line"
    GOODS_RECEIPTS ||--o| GOODS_RECEIPT_CONFIRMATIONS : "has replay result"
    GOODS_RECEIPTS ||--o{ STOCK_MOVEMENTS : "logical reference GOODS_RECEIPT"
    LOCATIONS ||--o{ STOCK_BALANCES : holds
    ITEMS ||--o{ STOCK_BALANCES : measures
    PURCHASES ||--o{ SUPPLIER_INVOICES : "is billed through"

    PURCHASE_ITEMS {
        integer purchase_item_id PK
        integer purchase_id FK
        integer item_id FK
        numeric quantity "ordered in Item Master units"
        numeric pricing_quantity "positive NUMERIC(14,2), default 1"
        numeric unit_cost "actual LKR for pricing_quantity"
        numeric line_total "quantity times price divided by pricing quantity, rounded to cents"
    }
```

The existing `purchases` and `purchase_items` tables are part of the shared database. The repository's `database/schema.sql` remains the focused supplier and catalog snapshot. An active `supplier_items` mapping establishes eligibility when creating, editing, or placing an order. Each line retains the actual price and pricing quantity independently of later mapping changes. Receiving uses only `quantity`. The [Stock Purchasing API guide](../../docs/api/stock-purchasing.md) covers the purchase workflow.

Each confirmed receipt has positive accepted lines, positive rejected lines or both. The rejection table has a unique receipt and purchase line pair. Its trigger verifies matching purchases. The confirmation table maps a unique request UUID to one receipt, a request fingerprint and a JSON response. Movement references are logical and the balance key remains location plus item. See the [GRN migration and deployment guide](../../docs/api/goods-receiving.md).

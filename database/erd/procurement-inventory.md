# Supplier and Item Master ERD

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

Both mapping foreign keys restrict parent deletion. A composite unique index covers supplier-to-item lookups. The separate `item_id` index supports item-to-supplier lookups.

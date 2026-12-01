CREATE TABLE accounts (
    id varchar(40) COLLATE "C" PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,40}$'),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    customer_id varchar(40) NOT NULL,
    customer_name varchar(40) NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 40),
    label varchar(40) NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 40),
    status varchar(10) NOT NULL CHECK (status IN ('ACTIVE', 'FROZEN')),
    opening_cents bigint NOT NULL CHECK (opening_cents BETWEEN 0 AND 999999999999),
    balance_cents bigint NOT NULL CHECK (balance_cents BETWEEN 0 AND 999999999999),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id)
);
CREATE INDEX accounts_owner_status_id ON accounts(owner_id, status, id);

CREATE TABLE operations (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reference varchar(24) COLLATE "C" NOT NULL UNIQUE CHECK (reference ~ '^[A-Za-z0-9_-]{1,24}$'),
    type varchar(10) NOT NULL CHECK (type IN ('DEPOSIT', 'WITHDRAW', 'TRANSFER')),
    idempotency_key uuid,
    fingerprint varchar(64),
    result jsonb,
    is_seed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, idempotency_key),
    UNIQUE (id, owner_id),
    CHECK ((is_seed AND idempotency_key IS NULL AND fingerprint IS NULL AND result IS NULL)
        OR (NOT is_seed AND idempotency_key IS NOT NULL AND fingerprint IS NOT NULL AND fingerprint ~ '^[0-9a-f]{64}$' AND result IS NOT NULL))
);
CREATE INDEX operations_owner_created ON operations(owner_id, created_at);

CREATE TABLE journal (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    account_id varchar(40) COLLATE "C" NOT NULL,
    type varchar(12) NOT NULL CHECK (type IN ('DEPOSIT', 'WITHDRAW', 'TRANSFER_IN', 'TRANSFER_OUT')),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999),
    date date NOT NULL,
    status varchar(10) NOT NULL DEFAULT 'COMPLETED' CHECK (status = 'COMPLETED'),
    balance_after_cents bigint NOT NULL CHECK (balance_after_cents BETWEEN 0 AND 999999999999),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (operation_id, owner_id) REFERENCES operations(id, owner_id) ON DELETE RESTRICT,
    FOREIGN KEY (account_id, owner_id) REFERENCES accounts(id, owner_id) ON DELETE RESTRICT,
    UNIQUE (operation_id, account_id)
);
CREATE INDEX journal_account_sequence ON journal(account_id, id DESC);
CREATE INDEX journal_owner_sequence ON journal(owner_id, id DESC);

-- A durable import marker prevents a subsequent boot from resetting live balances.
CREATE TABLE demo_imports (
    name varchar(40) PRIMARY KEY,
    digest varchar(64) NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    imported_at timestamptz NOT NULL DEFAULT now()
);

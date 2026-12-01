CREATE TABLE users (
    id uuid PRIMARY KEY,
    name varchar(100) NOT NULL CHECK (length(btrim(name)) > 0),
    email varchar(254) NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
    password_hash varchar(60) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

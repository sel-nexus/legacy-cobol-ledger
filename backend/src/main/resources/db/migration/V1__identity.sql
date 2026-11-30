CREATE TABLE users (
    id uuid PRIMARY KEY,
    name varchar(40) NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
    email varchar(254) NOT NULL,
    password_hash varchar(60) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_email_unique UNIQUE (email),
    CONSTRAINT users_email_normalized CHECK (email = lower(btrim(email)))
);

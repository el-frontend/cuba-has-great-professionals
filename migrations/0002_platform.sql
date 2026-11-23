-- Cada ambiente concede este permiso a cuentas verificadas con sus propios datos iniciales.
CREATE TABLE platform_operator (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

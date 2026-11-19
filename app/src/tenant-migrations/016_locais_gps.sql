-- Locais com GPS (coordenadas ou link do Google Maps) e local "manual" no evento (fora da lista de locais)
ALTER TABLE locations
  ADD COLUMN gps VARCHAR(300) NULL AFTER country;

ALTER TABLE events
  ADD COLUMN place_name    VARCHAR(150) NULL AFTER location_id,
  ADD COLUMN place_address VARCHAR(255) NULL AFTER place_name,
  ADD COLUMN place_gps     VARCHAR(300) NULL AFTER place_address;

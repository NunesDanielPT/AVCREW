-- Livro de ponto: tipo de trabalho (viagem, evento, condução, armazém/escritório) e viatura conduzida
ALTER TABLE time_entries
  ADD COLUMN activity   ENUM('trabalho','viagem','evento','conducao') NULL AFTER kind,
  ADD COLUMN vehicle_id INT UNSIGNED NULL AFTER event_id,
  ADD KEY ix_te_vehicle (vehicle_id),
  ADD CONSTRAINT fk_te_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE SET NULL;

-- Ligação da leitura de km ao registo de condução
ALTER TABLE vehicle_km_logs
  ADD COLUMN time_entry_id INT UNSIGNED NULL AFTER event_id,
  ADD CONSTRAINT fk_km_te FOREIGN KEY (time_entry_id) REFERENCES time_entries (id) ON DELETE SET NULL;

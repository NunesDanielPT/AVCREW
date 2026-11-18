-- As horas deixam de precisar de aprovação: ficam válidas ao registar
-- (responsáveis consultam e corrigem quando for preciso).
UPDATE time_entries SET status = 'aprovado' WHERE status = 'registado';
ALTER TABLE time_entries MODIFY status ENUM('registado','aprovado','rejeitado') NOT NULL DEFAULT 'aprovado';

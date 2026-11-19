-- Grupo "Financeiro" (área só de finanças) e condições acordadas por pessoa
INSERT INTO roles (code, name, level)
SELECT 'financeiro', 'Financeiro', 40 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM roles WHERE code = 'financeiro');

ALTER TABLE people
  ADD COLUMN day_hours        DECIMAL(4,1)  NULL AFTER weekly_hours,
  ADD COLUMN overtime_rate    DECIMAL(8,2)  NULL AFTER day_hours,
  ADD COLUMN work_schedule    VARCHAR(150)  NULL AFTER overtime_rate,
  ADD COLUMN conditions_note  VARCHAR(1000) NULL AFTER work_schedule;

-- Registo dos emails de pagamento enviados
ALTER TABLE freelancer_invoices
  ADD COLUMN emailed_at DATETIME NULL AFTER decided_at;

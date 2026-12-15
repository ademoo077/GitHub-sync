CREATE TABLE IF NOT EXISTS service_audit (id SERIAL, service TEXT, status TEXT);
INSERT INTO service_audit (id, service, status) VALUES (1, 'api-etat-civil', 'active');
INSERT INTO service_audit (id, service, status) VALUES (2, 'portail-citoyen', 'active');

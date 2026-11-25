-- FarmEZ: one agency assignment per job request.
-- Run against an existing farmez_db. Safe to re-run (CREATE IF NOT EXISTS / INSERT IGNORE).
--
-- The verified dashboards persist the same fields in the browser
-- (farmez_client_<id>_request_assignments) and on each job flow, because
-- client/agency selection already travels through JobRequestFlow.
-- This table is the MySQL record for the same assignment.

USE farmez_db;

CREATE TABLE IF NOT EXISTS job_request_assignments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_request_id INT UNSIGNED NOT NULL,
    agency_id INT UNSIGNED NOT NULL,
    assignment_type VARCHAR(32) NOT NULL DEFAULT 'individual',
    selection_group_id VARCHAR(64) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    estimated_cost DECIMAL(12,2) NULL,
    selected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_job_request_assignment (job_request_id),
    INDEX idx_jra_agency (agency_id),
    INDEX idx_jra_group (selection_group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Eight demo agencies: five can do harvesting and planting, one harvesting only,
-- one planting only, one both types but too few workers for 10 + 5.
INSERT IGNORE INTO agencies (
    id, agency_name, contact_number, email, password, service_areas, job_types,
    id_document, clearance_document, latitude, longitude, is_verified, status
) VALUES
(9101, 'Verde Crew Cooperative', '09170001001', 'verde.crew@farmez.demo', 'demo-not-a-login', '["Bacolod City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.67650000, 122.95090000, 1, 'approved'),
(9102, 'CaneLink Farm Hands', '09170001002', 'canelink@farmez.demo', 'demo-not-a-login', '["Talisay City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.73730000, 122.96680000, 1, 'approved'),
(9103, 'StarHarvest Partners', '09170001003', 'starharvest@farmez.demo', 'demo-not-a-login', '["Bacolod City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.68400000, 122.95630000, 1, 'approved'),
(9104, 'PlainField Labor', '09170001004', 'plainfield@farmez.demo', 'demo-not-a-login', '["Silay City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.79600000, 122.97360000, 1, 'approved'),
(9105, 'TwinAcre Workforce', '09170001005', 'twinacre@farmez.demo', 'demo-not-a-login', '["Bago City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.53800000, 122.83800000, 1, 'approved'),
(9106, 'HarvestOnly Gang', '09170001006', 'harvestonly@farmez.demo', 'demo-not-a-login', '["Bacolod City, Negros Occidental"]', '["Harvesting"]', 'demo-id', 'demo-clearance', 10.66700000, 122.94500000, 1, 'approved'),
(9107, 'Seedline Planters', '09170001007', 'seedline@farmez.demo', 'demo-not-a-login', '["Murcia, Negros Occidental"]', '["Planting"]', 'demo-id', 'demo-clearance', 10.60580000, 123.04150000, 1, 'approved'),
(9108, 'ShortBench Agri', '09170001008', 'shortbench@farmez.demo', 'demo-not-a-login', '["Bacolod City, Negros Occidental"]', '["Harvesting","Planting"]', 'demo-id', 'demo-clearance', 10.69000000, 122.96000000, 1, 'approved');

-- Available headcount encoded as one worker row per person is large.
-- Listings carry the available counts the scenario needs.
INSERT IGNORE INTO agency_listings (
    id, agency_id, title, description, service_types, workers_available,
    hourly_rate_min, hourly_rate_max, service_area, latitude, longitude, status
) VALUES
(91011, 9101, 'Harvesting crew', 'Available harvesting workers', '["Harvesting"]', 12, 480, 480, 'Bacolod City, Negros Occidental', 10.67650000, 122.95090000, 'active'),
(91012, 9101, 'Planting crew', 'Available planting workers', '["Planting"]', 8, 480, 480, 'Bacolod City, Negros Occidental', 10.67650000, 122.95090000, 'active'),
(91021, 9102, 'Harvesting crew', 'Available harvesting workers', '["Harvesting"]', 10, 450, 450, 'Talisay City, Negros Occidental', 10.73730000, 122.96680000, 'active'),
(91022, 9102, 'Planting crew', 'Available planting workers', '["Planting"]', 5, 450, 450, 'Talisay City, Negros Occidental', 10.73730000, 122.96680000, 'active'),
(91031, 9103, 'Harvesting crew', 'Available harvesting workers', '["Harvesting"]', 15, 500, 500, 'Bacolod City, Negros Occidental', 10.68400000, 122.95630000, 'active'),
(91032, 9103, 'Planting crew', 'Available planting workers', '["Planting"]', 6, 500, 500, 'Bacolod City, Negros Occidental', 10.68400000, 122.95630000, 'active'),
(91041, 9104, 'Harvesting crew', 'Available harvesting workers', '["Harvesting"]', 11, 460, 460, 'Silay City, Negros Occidental', 10.79600000, 122.97360000, 'active'),
(91042, 9104, 'Planting crew', 'Available planting workers', '["Planting"]', 7, 460, 460, 'Silay City, Negros Occidental', 10.79600000, 122.97360000, 'active'),
(91051, 9105, 'Harvesting crew', 'Available harvesting workers', '["Harvesting"]', 10, 470, 470, 'Bago City, Negros Occidental', 10.53800000, 122.83800000, 'active'),
(91052, 9105, 'Planting crew', 'Available planting workers', '["Planting"]', 5, 470, 470, 'Bago City, Negros Occidental', 10.53800000, 122.83800000, 'active'),
(91061, 9106, 'Harvesting crew', 'Harvesting only', '["Harvesting"]', 20, 450, 450, 'Bacolod City, Negros Occidental', 10.66700000, 122.94500000, 'active'),
(91071, 9107, 'Planting crew', 'Planting only', '["Planting"]', 12, 455, 455, 'Murcia, Negros Occidental', 10.60580000, 123.04150000, 'active'),
(91081, 9108, 'Harvesting crew', 'Too few harvesters for a 10-worker request', '["Harvesting"]', 4, 490, 490, 'Bacolod City, Negros Occidental', 10.69000000, 122.96000000, 'active'),
(91082, 9108, 'Planting crew', 'Too few planters for a 5-worker request', '["Planting"]', 2, 490, 490, 'Bacolod City, Negros Occidental', 10.69000000, 122.96000000, 'active');

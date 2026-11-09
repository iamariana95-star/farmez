<?php
header('Content-Type: application/json');
ini_set('display_errors', 0);
include '../db.php';
require_once __DIR__ . '/admin_db_helpers.php';

function ensureClientColumns(PDO $pdo): void
{
    adminEnsureUserColumns($pdo);
}

try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        throw new Exception('Invalid request method');
    }

    $fullName = $_POST['fullName'] ?? '';
    $contact = $_POST['contact'] ?? '';
    $email = $_POST['email'] ?? '';
    $password = $_POST['password'] ?? '';

    $farmLocation = trim($_POST['farmLocation'] ?? '');
    $agencyId = isset($_POST['agencyId']) && $_POST['agencyId'] !== '' ? (int) $_POST['agencyId'] : null;
    $latitude = $_POST['latitude'] ?? null;
    $longitude = $_POST['longitude'] ?? null;

    if (empty($fullName) || empty($contact) || empty($email) || empty($password)) {
        throw new Exception('Missing required fields');
    }

    if (!isset($_FILES['idUpload']) || $_FILES['idUpload']['error'] !== UPLOAD_ERR_OK) {
        throw new Exception('ID document is required');
    }

    $uploadDir = '../uploads/';
    if (!is_dir($uploadDir)) {
        mkdir($uploadDir, 0755, true);
    }

    $file = $_FILES['idUpload'];
    $ext = pathinfo($file['name'], PATHINFO_EXTENSION);
    $fileName = 'client_id_' . time() . '_' . uniqid() . '.' . $ext;
    $targetPath = $uploadDir . $fileName;

    if (!move_uploaded_file($file['tmp_name'], $targetPath)) {
        throw new Exception('Failed to save uploaded file');
    }

    ensureClientColumns($pdo);

    $hashed_password = password_hash($password, PASSWORD_DEFAULT);

    $sql = "INSERT INTO clients (full_name, contact, email, password, farm_location, id_document, agency_id, latitude, longitude, is_verified, status)
            VALUES (:full_name, :contact, :email, :password, :farm_location, :id_document, :agency_id, :latitude, :longitude, 0, 'pending')";

    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([
        ':full_name' => trim($fullName),
        ':contact' => trim($contact),
        ':email' => trim($email),
        ':password' => $hashed_password,
        ':farm_location' => $farmLocation !== '' ? $farmLocation : 'Negros Occidental',
        ':id_document' => 'uploads/' . $fileName,
        ':agency_id' => $agencyId > 0 ? $agencyId : null,
        ':latitude' => $latitude !== null && $latitude !== '' ? $latitude : null,
        ':longitude' => $longitude !== null && $longitude !== '' ? $longitude : null,
    ]);

    if (!$result) {
        throw new Exception('Database insert failed');
    }

    echo json_encode([
        'status' => 'success',
        'message' => 'Client registration successful!',
    ]);
} catch (PDOException $e) {
    error_log('PDO Error: ' . $e->getMessage());
    http_response_code(400);
    echo json_encode([
        'status' => 'error',
        'message' => 'Database error: ' . $e->getMessage(),
    ]);
} catch (Exception $e) {
    error_log('Exception: ' . $e->getMessage());
    http_response_code(400);
    echo json_encode([
        'status' => 'error',
        'message' => $e->getMessage(),
    ]);
}

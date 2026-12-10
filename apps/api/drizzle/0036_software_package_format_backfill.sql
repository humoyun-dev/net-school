-- Qo'lda yozilgan: 0035 barcha qatorlarga 'msi' qo'ydi; imzolangan yangilanishlar (.nsu) fayl nomidan tuzatiladi.
UPDATE "software_packages" SET "format" = 'nsu' WHERE lower("file_name") LIKE '%.nsu';

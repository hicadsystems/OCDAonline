-- The app's own tables, as its queries use them. For tests only.
CREATE TABLE admins (Id INT AUTO_INCREMENT PRIMARY KEY, fullname VARCHAR(50), email VARCHAR(100), password VARCHAR(255), role VARCHAR(20), active TINYINT DEFAULT 1, created_at DATETIME);
CREATE TABLE members (Id INT AUTO_INCREMENT PRIMARY KEY, PhoneNumber VARCHAR(20) UNIQUE, phoneno2 VARCHAR(20), Surname VARCHAR(100), othernames VARCHAR(100), Title VARCHAR(50), HonTitle VARCHAR(100), Sex VARCHAR(10), Quarters VARCHAR(100), Ward VARCHAR(100), State VARCHAR(50), Town VARCHAR(100), DOB DATE, Qualifications VARCHAR(100), Profession VARCHAR(100), exitdate DATE, Password VARCHAR(255), CreatedAt DATETIME, email VARCHAR(100), createdby INT);
CREATE TABLE memberledger (id INT AUTO_INCREMENT PRIMARY KEY, phoneno VARCHAR(20), transdate DATE, amount DECIMAL(18,2), remark VARCHAR(100), paydate DATE, created_by INT, comment VARCHAR(255));
CREATE TABLE ocdaexpenses (id INT AUTO_INCREMENT PRIMARY KEY, docdate DATE, project VARCHAR(255), remarks VARCHAR(100), amount DECIMAL(18,2), voucher VARCHAR(100), created_by INT);
CREATE TABLE monthlysummary (period VARCHAR(20) PRIMARY KEY, openbalance DECIMAL(18,2), Debitbalance DECIMAL(18,2), Creditbalance DECIMAL(18,2), Netbalance DECIMAL(18,2));
CREATE TABLE stdxpenses (expscode VARCHAR(20), expsdesc VARCHAR(100));
CREATE TABLE incomeclassification (incomecode VARCHAR(20), incomedesc VARCHAR(100));
CREATE TABLE notices (id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), content TEXT, type VARCHAR(20), created_by INT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE title (title VARCHAR(50));
CREATE TABLE qualfication (qualification VARCHAR(100));
CREATE TABLE oyinwards (ward VARCHAR(100), Quarter VARCHAR(100));
CREATE TABLE hontitle (Htitle VARCHAR(100), titlerank INT);
CREATE TABLE state (statename VARCHAR(50), statecode VARCHAR(10));

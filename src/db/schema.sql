CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(
 uid TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,salt TEXT,password_key TEXT,
 link_digest TEXT UNIQUE,link_until INTEGER,last_mail INTEGER);
CREATE TABLE IF NOT EXISTS sessions(
 digest TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE,email TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS session_owner ON sessions(uid);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS templates(name TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs(
 seq INTEGER PRIMARY KEY, at INTEGER NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,object TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS test_series(
 id TEXT PRIMARY KEY, v INTEGER NOT NULL CHECK(v>=1),public INTEGER NOT NULL CHECK(public IN(0,1)),
 price INTEGER NOT NULL CHECK(price>=0),days INTEGER NOT NULL CHECK(days>=0),summary TEXT NOT NULL CHECK(json_valid(summary)));
CREATE TABLE IF NOT EXISTS tests(
 s TEXT NOT NULL REFERENCES test_series(id),p TEXT NOT NULL, PRIMARY KEY(s,p));
CREATE TABLE IF NOT EXISTS questions(
 id TEXT PRIMARY KEY, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS question_versions(
 id TEXT PRIMARY KEY,question TEXT NOT NULL REFERENCES questions(id),created INTEGER NOT NULL,
 subject TEXT NOT NULL,topic TEXT NOT NULL,kind TEXT NOT NULL,content TEXT NOT NULL CHECK(json_valid(content)));
CREATE INDEX IF NOT EXISTS revisions ON question_versions(question,created DESC);
CREATE INDEX IF NOT EXISTS bank_filter ON question_versions(subject,topic,kind);
CREATE TABLE IF NOT EXISTS question_media(
 version TEXT NOT NULL REFERENCES question_versions(id),media TEXT NOT NULL REFERENCES media(id),PRIMARY KEY(version,media));
CREATE INDEX IF NOT EXISTS media_usage ON question_media(media);
CREATE TABLE IF NOT EXISTS published_tests(
 id TEXT PRIMARY KEY,meta TEXT NOT NULL,base TEXT NOT NULL,body TEXT NOT NULL,solutions TEXT NOT NULL,
 created INTEGER NOT NULL, CHECK(json_array_length(body)=json_array_length(solutions)));
CREATE TABLE IF NOT EXISTS test_questions(
 snapshot TEXT NOT NULL REFERENCES published_tests(id),position INTEGER NOT NULL CHECK(position>=0),
 version TEXT NOT NULL REFERENCES question_versions(id),rule TEXT NOT NULL,PRIMARY KEY(snapshot,position));
CREATE INDEX IF NOT EXISTS question_usage ON test_questions(version,snapshot);
CREATE TABLE IF NOT EXISTS releases(
 s TEXT NOT NULL,p TEXT NOT NULL,v INTEGER NOT NULL,snapshot TEXT NOT NULL REFERENCES published_tests(id),
 PRIMARY KEY(s,p,v),FOREIGN KEY(s,p) REFERENCES tests(s,p));
CREATE INDEX IF NOT EXISTS release_papers ON releases(s,v);
CREATE INDEX IF NOT EXISTS release_usage ON releases(snapshot);
CREATE TABLE IF NOT EXISTS exam_attempts(
 id TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES accounts(uid),s TEXT NOT NULL,p TEXT NOT NULL,v INTEGER NOT NULL,
 title TEXT NOT NULL,started INTEGER,deadline INTEGER NOT NULL,completed INTEGER,
 FOREIGN KEY(s,p,v) REFERENCES releases(s,p,v));
CREATE UNIQUE INDEX IF NOT EXISTS active_exam ON exam_attempts(uid,s,p) WHERE completed IS NULL;
CREATE INDEX IF NOT EXISTS student_history ON exam_attempts(uid,deadline DESC);
CREATE INDEX IF NOT EXISTS test_history ON exam_attempts(s,p,v,completed DESC);
CREATE INDEX IF NOT EXISTS expiring ON exam_attempts(deadline) WHERE completed IS NULL;
CREATE TABLE IF NOT EXISTS attempt_answers(
 id TEXT PRIMARY KEY REFERENCES exam_attempts(id),rev INTEGER NOT NULL DEFAULT 0,
 answers TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(answers)),saved INTEGER);
CREATE TABLE IF NOT EXISTS results(
 id TEXT PRIMARY KEY REFERENCES exam_attempts(id),submitted INTEGER NOT NULL,score REAL NOT NULL,total REAL NOT NULL CHECK(total>0),
 stats TEXT, CHECK(score<=total+0.000001));
CREATE INDEX IF NOT EXISTS result_time ON results(submitted DESC);
CREATE TRIGGER IF NOT EXISTS initialize_answers AFTER INSERT ON exam_attempts BEGIN
 INSERT INTO attempt_answers(id) VALUES(NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS close_attempt AFTER INSERT ON results BEGIN
 UPDATE exam_attempts SET completed=NEW.submitted WHERE id=NEW.id;
END;
CREATE TABLE IF NOT EXISTS checkout_orders(
 receipt TEXT PRIMARY KEY,provider TEXT UNIQUE,uid TEXT NOT NULL REFERENCES accounts(uid),s TEXT NOT NULL REFERENCES test_series(id),
 amount INTEGER NOT NULL CHECK(amount>0),days INTEGER NOT NULL CHECK(days>=0),
 status TEXT NOT NULL CHECK(status IN ('creating','pending','paid','refunded','review','cancelled')),
 created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_checkout ON checkout_orders(uid,s) WHERE status IN ('creating','pending','review');
CREATE INDEX IF NOT EXISTS order_history ON checkout_orders(updated DESC);
CREATE TABLE IF NOT EXISTS payments(
 id TEXT PRIMARY KEY,receipt TEXT NOT NULL REFERENCES checkout_orders(receipt),amount INTEGER NOT NULL CHECK(amount>0),captured INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('captured','refunded','duplicate')));
CREATE INDEX IF NOT EXISTS payment_order ON payments(receipt);
CREATE TABLE IF NOT EXISTS purchases(
 uid TEXT NOT NULL REFERENCES accounts(uid),s TEXT NOT NULL REFERENCES test_series(id),
 payment TEXT NOT NULL UNIQUE REFERENCES payments(id),granted INTEGER NOT NULL,expires INTEGER,PRIMARY KEY(uid,s));
CREATE TABLE IF NOT EXISTS refunds(
 id TEXT PRIMARY KEY,payment TEXT NOT NULL,amount INTEGER,processed INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS refund_time ON refunds(processed DESC);
CREATE INDEX IF NOT EXISTS refund_payment ON refunds(payment);
CREATE TABLE IF NOT EXISTS payment_events(
 id TEXT PRIMARY KEY,kind TEXT NOT NULL,provider TEXT,payment TEXT,at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS event_time ON payment_events(at DESC);
CREATE TABLE IF NOT EXISTS series_revisions(s TEXT NOT NULL REFERENCES test_series(id),v INTEGER NOT NULL,info TEXT NOT NULL,PRIMARY KEY(s,v));
CREATE TRIGGER IF NOT EXISTS grant_payment AFTER INSERT ON payments BEGIN
 UPDATE payments SET state='refunded' WHERE id=NEW.id AND EXISTS(SELECT 1 FROM refunds WHERE payment=NEW.id);
 INSERT INTO purchases(uid,s,payment,granted,expires)
 SELECT uid,s,NEW.id,NEW.captured,CASE days WHEN 0 THEN NULL ELSE NEW.captured+days*86400000 END
 FROM checkout_orders WHERE receipt=NEW.receipt AND (SELECT state FROM payments WHERE id=NEW.id)='captured'
 ON CONFLICT(uid,s) DO UPDATE SET payment=excluded.payment,granted=excluded.granted,expires=excluded.expires
 WHERE purchases.expires<=excluded.granted;
 UPDATE payments SET state='duplicate' WHERE id=NEW.id AND state='captured' AND NOT EXISTS(SELECT 1 FROM purchases WHERE payment=NEW.id);
 UPDATE checkout_orders SET status=CASE (SELECT state FROM payments WHERE id=NEW.id)
 WHEN 'refunded' THEN 'refunded' WHEN 'duplicate' THEN 'review' ELSE 'paid' END, updated=NEW.captured WHERE receipt=NEW.receipt;
END;
CREATE TRIGGER IF NOT EXISTS revoke_payment AFTER INSERT ON refunds BEGIN
 DELETE FROM purchases WHERE payment=NEW.payment;
 UPDATE payments SET state='refunded' WHERE id=NEW.payment;
 UPDATE checkout_orders SET status='refunded',updated=NEW.processed WHERE receipt=(SELECT receipt FROM payments WHERE id=NEW.payment);
END;

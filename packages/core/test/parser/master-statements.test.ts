// Statements that ClickHouse master changed outside SELECT; verdicts and messages are what its binary reports.
import { describe } from "node:test";

import { accepts, rejects } from "./helpers.js";

describe("Bareword literals as type names", () => {
  rejects([
    ["CREATE TABLE t (x `true`) ENGINE = Memory", 24, "Expected type name"],
    ["CREATE TABLE t (x Nullable(`nan`)) ENGINE = Memory", 32, "Expected type name"],
    ["CREATE TABLE t (x Infinity) ENGINE = Memory", 26, "Expected type name"],
    ["CREATE TABLE t (x `False`) ENGINE = Memory", 25, "Expected type name"],
    ["SELECT CAST(1 AS `Inf`)", 22, "Expected one of: AS, token, Comma, type name"],
  ]);
});

describe("Profile events as quota limits", () => {
  accepts([
    "CREATE QUOTA q FOR INTERVAL 1 day MAX S3GetObject = 100000, FailedQuery = 50 TO default",
    "ALTER QUOTA q FOR INTERVAL 1 day S3GetObject MAX 5",
    "CREATE QUOTA q FOR INTERVAL 1 day MAX S3GetObject = 1.5",
  ]);

  rejects([
    [
      "CREATE QUOTA q FOR INTERVAL 1 day MAX NoSuchEvent = 1",
      50,
      "Quota limit cannot be set for `NoSuchEvent`. Expected one of the predefined resource types (e.g. 'queries', " +
        "'errors', 'read_rows') or the name of a profile event (see the `system.events` table)",
    ],
    ["CREATE QUOTA q FOR INTERVAL 1 day MAX queries = 1, s3getobject = 2", 63, "Quota limit cannot be set for `s3getobject`…"],
    // Without `=` an unknown name only ends the limits.
    ["CREATE QUOTA q FOR INTERVAL 1 day nosuch MAX 5", 41, "Expected end of query"],
    ["CREATE QUOTA q FOR INTERVAL 1 day MAX S3GetObject = '1x'", 52, "Cannot parse input: expected 'eof' before: 'x'"],
  ]);
});

describe("SYSTEM AMBER", () => {
  accepts([
    "SYSTEM DROP AMBER NODE 'n'",
    "SYSTEM DROP AMBER NODE IF EXISTS 'n'",
    "SYSTEM ALLOCATE AMBER VOLUME IN CLUSTER 1",
    "SYSTEM CREATE AMBER VOLUME 1 IN CLUSTER 2 SHARDS 3 SEGMENTS 4",
    "SYSTEM DROP AMBER VOLUME 1 FROM CLUSTER 2",
  ]);

  rejects([
    ["SYSTEM DROP AMBER", 17, "Expected one of: NODE, VOLUME"],
    ["SYSTEM DROP AMBER NODE n", 23, "Expected one of: IF EXISTS, string literal"],
    ["SYSTEM ALLOCATE AMBER VOLUME IN CLUSTER -1", 40, "Expected unsigned integer"],
    ["SYSTEM CREATE AMBER VOLUME 1 IN CLUSTER 2 SHARDS 3", 50, "Expected SEGMENTS"],
    ["SYSTEM DROP AMBER VOLUME 1 FROM", 31, "Expected CLUSTER"],
    ["SYSTEM xyz", 7, "Expected one of: …"],
  ]);
});

describe("TimeSeries targets", () => {
  accepts(["CREATE TABLE ts ENGINE = TimeSeries DATA INNER UUID '10000000-0000-0000-0000-000000000000'"]);

  rejects([
    ["CREATE TABLE ts ENGINE = TimeSeries DATA INNER UUID '00000000-0000-0000-0000-000000000000'", 52, "DATA INNER UUID cannot use a Nil UUID"],
    ["CREATE TABLE ts ENGINE = TimeSeries TAGS INNER UUID '00000000000000000000000000000000'", 52, "TAGS INNER UUID cannot use a Nil UUID"],
    ["CREATE TABLE ts ENGINE = TimeSeries METRICS INNER UUID '00000000-0000-0000-0000-000000000000'", 55, "METRICS INNER UUID cannot use a Nil UUID"],
    ["CREATE TABLE ts ENGINE = TimeSeries DATA {db:Identifier}.t", 41, "Expected one of: INNER UUID, INNER COLUMNS, INNER, storage definition, …"],
    ["CREATE TABLE ts ENGINE = TimeSeries DATA d.{t:Identifier}", 43, "Expected one of: identifier, end of query"],
  ]);
});

describe("New privileges", () => {
  accepts([
    "GRANT AI FUNCTIONS ON *.* TO u",
    "GRANT aiGenerate, aiClassify ON *.* TO john",
    "GRANT HANDLER ADMIN ON *.* TO u",
    "REVOKE HANDLER ADMIN ON *.* FROM u",
    "GRANT SYSTEM DROP AMBER NODE ON *.* TO u",
  ]);
});

describe("WITH before INSERT", () => {
  rejects([
    [
      "WITH 1 AS a INSERT INTO t SELECT 1 UNION ALL (WITH 2 AS b SELECT b SETTINGS max_threads = 1)",
      92,
      "Only one WITH should be presented, either before INSERT or SELECT.",
    ],
  ]);
});

// The block below covers the syntax master a77235e (27.1) added on top of d45f558;
// verdicts, positions and messages are what the 27.1.1.550 binary reports.

describe("OFFSET after LIMIT BY", () => {
  accepts(["SELECT a FROM t LIMIT 1 BY a OFFSET 2"]);
  rejects([
    [
      "SELECT a FROM t LIMIT 1 BY a OFFSET 2 LIMIT AFTER 1 UNTIL 2",
      38,
      "Expected one of: token, DoubleColon, OR, AND, IS NOT DISTINCT FROM, …",
    ],
  ]);
});

describe("Keyed recursive CTE USING KEY", () => {
  accepts([
    "WITH RECURSIVE r USING KEY (k) AS (SELECT 1 AS k) SELECT * FROM r",
    "WITH RECURSIVE r USING KEY (k1, k2) AS (SELECT 1 AS k1, 2 AS k2) SELECT * FROM r",
  ]);
});

describe("A column named from under deep parenthesization", () => {
  // The reentrancy guard of the from-lookahead keeps this nesting inside the parser budget.
  accepts([
    "SELECT " + "(from + ".repeat(40) + "1" + ")".repeat(40) + " FROM (SELECT 1 AS `from`)",
    "SELECT " + "(from AND ".repeat(40) + "1" + ")".repeat(40) + " FROM (SELECT 1 AS `from`)",
    "SELECT " + "(from IN (".repeat(40) + "1" + "))".repeat(40) + " FROM (SELECT 1 AS `from`)",
  ]);
});

describe("SETTINGS map() values", () => {
  accepts([
    "SELECT 1 SETTINGS x = map('a', 'b')",
    "SELECT 1 SETTINGS x = map('a', 'b', 'c', 'd')",
  ]);
});

describe("SYSTEM 27.1 additions", () => {
  accepts([
    "SYSTEM CLEAR SCHEMA CACHE FOR GCS",
    "SYSTEM UNLOCK SNAPSHOT 'snap' FROM coll",
    "SYSTEM CLEAR AI CALL RESULT CACHE",
    "SYSTEM DROP AI CALL RESULT CACHE",
  ]);
  rejects([
    [
      "SYSTEM UNLOCK SNAPSHOT 'snap' FROM 'b'",
      35,
      "Expected one of: identifier with optional parameters, identifier with parameters, identifier",
    ],
  ]);
});

describe("EXPLAIN SUBSTRAIT", () => {
  accepts(["EXPLAIN SUBSTRAIT SELECT 1"]);
});

describe("ALTER ON LOCAL GROUP and EXECUTE", () => {
  accepts([
    "ALTER TABLE t MODIFY SETTING x = 1 ON LOCAL GROUP",
    "ALTER TABLE t RESET SETTING x ON LOCAL GROUP",
    "ALTER TABLE t EXECUTE cmd(1, 2)",
  ]);
});

describe("Iceberg warehouse", () => {
  accepts([
    "CREATE ICEBERG WAREHOUSE w SETTINGS a = 1",
    "CREATE ICEBERG WAREHOUSE IF NOT EXISTS w SETTINGS a = 1, b = 2",
    "DROP ICEBERG WAREHOUSE w",
    "DROP ICEBERG WAREHOUSE IF EXISTS w",
  ]);
});

describe("TRUNCATE TABLES FROM", () => {
  accepts(["TRUNCATE TABLES FROM db", "TRUNCATE ALL TABLES FROM db NOT LIKE 'x'"]);
});

describe("PARTITION nested cast", () => {
  accepts([
    "ALTER TABLE t DROP PARTITION CAST(20260624, 'UInt64')",
    "ALTER TABLE t DROP PARTITION _CAST(_CAST(20260624, 'UInt64'), 'UInt32')",
  ]);
});

describe("Table identifiers forbid JSON subcolumns", () => {
  rejects([
    [
      "SELECT 1 FROM json.^a",
      21,
      "Expected one of: token sequence, Dot, token, OpeningRoundBracket, end of query",
    ],
    [
      "SELECT 1 FROM json.a.arr[].arr1",
      31,
      "Expected one of: ParserArrayOfJSONIdentifierDelimiter, token sequence, OpeningSquareBracket, Dot, token, OpeningRoundBracket, end of query",
    ],
  ]);
});

describe("Query parameter must be Identifier type", () => {
  rejects([["SELECT * FROM {db:String}.t", 24, "Expected substitution type (identifier)"]]);
});

describe("Masking policy PRIORITY and WHERE aliases", () => {
  accepts([
    "CREATE MASKING POLICY p ON t UPDATE x=0 PRIORITY 9223372036854775807",
    "CREATE MASKING POLICY p ON t UPDATE x=0 WHERE (x AS a) + 1",
  ]);

  rejects([
    // number rounds 2^63-1 up to 2^63, so only the exact integer tells the two apart.
    ["CREATE MASKING POLICY p ON t UPDATE x=0 PRIORITY 9223372036854775808", 68, "Expected end of query"],
    ["CREATE MASKING POLICY p ON t UPDATE x=0 WHERE (x AS a)", 54, "Top-level aliases are not allowed in masking policy WHERE conditions."],
  ]);
});

describe("OFFSET with LIMIT AFTER/UNTIL", () => {
  rejects([["SELECT DISTINCT ON (x) x FROM t OFFSET 2 LIMIT AFTER 1", 54, "OFFSET is not supported together with LIMIT AFTER/UNTIL"]]);
});

describe("SYSTEM DROP REPLICA FROM TABLE", () => {
  accepts(["SYSTEM DROP REPLICA 'r' FROM TABLE db.t"]);

  rejects([["SYSTEM DROP REPLICA 'r' FROM TABLE", 34, "Expected one of: compound identifier, identifier"]]);
});

describe("STATISTICS declarations with query parameters", () => {
  accepts([
    "ALTER TABLE t DROP STATISTICS {col:Identifier}",
    "ALTER TABLE t CLEAR STATISTICS {col:Identifier}",
  ]);
});

describe("SHOW COLUMNS and SHOW INDEXES source", () => {
  rejects([
    ["SHOW COLUMNS FROM t.^a", 20, "Expected one of: identifier, end of query"],
    [
      "SHOW INDEXES FROM t.a[]",
      21,
      "Expected one of: token, Dot, WHERE, INTO OUTFILE, FORMAT, SETTINGS, ParallelWithClause, PARALLEL WITH, end of query",
    ],
  ]);
});

describe("A parameter in the middle of a table identifier with UUID", () => {
  rejects([
    ["SELECT 1 FROM db.{t:Identifier}.c UUID", 38, "Expected string literal"],
    ["SELECT 1 FROM db.{t:Identifier}.c UUID '123e4567-e89b-12d3-a456-426614174000'", 77, "Expected string literal"],
    [
      "SELECT 1 FROM db.{t:Identifier}.c",
      33,
      "Expected one of: ParserArrayOfJSONIdentifierDelimiter, token sequence, OpeningSquareBracket, Dot, token, UUID",
    ],
  ]);
});

describe("512-bit integer types", () => {
  accepts([
    "CREATE TABLE t (x UInt512) ENGINE = Memory",
    "CREATE TABLE t (x Int512(1)) ENGINE = Memory",
  ]);

  rejects([["CREATE TABLE t (x Int512(1,2)) ENGINE = Memory", 26, "Expected one of: SIGNED, UNSIGNED"]]);
});

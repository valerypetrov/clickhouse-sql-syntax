import assert from "node:assert/strict";
import { test } from "node:test";

import type { Diagnostic } from "clickhouse-sql-syntax";

import { errorSummary } from "../src/clickhouse.js";
import { compare, formatReport, signature, statementKind, utf16Offset } from "../src/compare.js";
import type { Corpus, Entry } from "../src/corpus.js";

function corpusOf(entries: Omit<Entry, "file" | "line">[]): Corpus {
  return {
    header: { clickhouse: "test", gitHash: "", source: "", note: "", statements: entries.length, mutations: 0 },
    entries: entries.map((e, i) => ({ file: "t.sql", line: i + 1, ...e })),
  };
}

function error(start: number, message = "Expected end of query"): Diagnostic {
  return { message, start, end: start + 1, line: 1, col: start + 1, severity: "error" };
}

test("counts the four outcomes and the position matches", () => {
  const corpus = corpusOf([
    { sql: "SELECT 1", valid: true },
    { sql: "SELECT 2", valid: true },
    { sql: "SELECT (", valid: false, position: 9, message: "Expected one of: x" },
    { sql: "SELECT )", valid: false, position: 8, message: "Expected end of query" },
    { sql: "SELECT ,", valid: false, position: 8 },
    { sql: "SELECT boom", valid: true },
  ]);
  const fake = (sql: string): Diagnostic[] => {
    if (sql === "SELECT boom") throw new Error("boom");
    if (sql === "SELECT 2") return [error(0)];
    if (sql === "SELECT (") return [error(8)];
    if (sql === "SELECT )") return [error(7)];
    return [];
  };
  const { metrics, falsePositives, falseNegatives, positionMismatches, thrown } = compare(corpus, fake, "test");
  assert.equal(metrics.validAccepted, 1);
  assert.equal(metrics.validRejected, 1);
  assert.equal(metrics.validThrew, 1);
  assert.equal(metrics.invalidRejected, 2);
  assert.equal(metrics.invalidAccepted, 1);
  assert.equal(metrics.verdictAgreement, 3 / 6);
  assert.equal(metrics.positionCompared, 2);
  assert.equal(metrics.positionMatch, 1);
  assert.equal(metrics.messageMatch, 0.5);
  assert.deepEqual(
    [falsePositives.length, falseNegatives.length, positionMismatches.length, thrown.length],
    [1, 1, 0, 1],
  );
});

test("a check() that always throws scores 0", () => {
  const corpus = corpusOf([{ sql: "SELECT 1", valid: true }, { sql: "SELECT (", valid: false, position: 9 }]);
  const report = compare(corpus, () => {
    throw new Error("not implemented");
  }, "test");
  assert.equal(report.metrics.verdictAgreement, 0);
  assert.equal(report.metrics.validThrew + report.metrics.invalidThrew, 2);
  assert.match(formatReport(report, 3), /check\(\) threw on 2 statements/);
});

test("a message ending in its own period matches the corpus text without it", () => {
  const corpus = corpusOf([
    { sql: "SELECT (1", valid: false, position: 8, message: "Unmatched parentheses: '(' at position 8 is never closed" },
    { sql: "SELECT 1 +", valid: false, position: 11, message: "Expected one of: token, OR" },
  ]);
  const fake = (sql: string): Diagnostic[] =>
    sql === "SELECT (1" ? [error(7, "Unmatched parentheses: '(' at position 8 is never closed.")] : [error(10, "Expected one of: token, OR")];
  assert.equal(compare(corpus, fake, "test").metrics.messageMatch, 1);
});

test("a statement that another build reads as check() does is a version gap, not a disagreement", () => {
  const live = corpusOf([
    { sql: "SELECT new", valid: false, position: 8, message: "Expected end of query" },
    { sql: "SELECT old", valid: true },
    { sql: "SELECT bug", valid: true },
  ]);
  live.header.gitHash = "release";
  const reference = corpusOf([
    { sql: "SELECT new", valid: true },
    { sql: "SELECT old", valid: false, position: 8, message: "Expected end of query" },
    { sql: "SELECT bug", valid: true },
  ]);
  reference.header.clickhouse = "master";
  const fake = (sql: string): Diagnostic[] => (sql === "SELECT new" ? [] : [error(7)]);
  const report = compare(live, fake, "test", reference);
  assert.deepEqual(report.versionGaps.map((c) => [c.sql, c.clickhouseVerdict, c.referenceVerdict]), [
    ["SELECT new", "fails at 7: Expected end of query", "valid"],
    ["SELECT old", "valid", "fails at 7: Expected end of query"],
  ]);
  assert.deepEqual([report.metrics.statements, report.metrics.versionGaps, report.falsePositives.length], [1, 2, 1]);
  assert.match(formatReport(report, 3), /Version gaps.*ClickHouse master reads these as check\(\) does/);
  // Labels of the same build have no gaps.
  reference.header.gitHash = "release";
  assert.equal(compare(live, fake, "test", reference).versionGaps.length, 0);
});

test("a statement absent from another build's labels is a version gap, not a message mismatch", () => {
  const live = corpusOf([
    { sql: "SELECT changed", valid: false, position: 8, message: "Expected one of: old" },
    { sql: "SELECT same", valid: false, position: 8, message: "Expected end of query" },
  ]);
  live.header.gitHash = "release";
  const reference = corpusOf([{ sql: "SELECT same", valid: false, position: 8, message: "Expected end of query" }]);
  reference.header.gitHash = "master";
  const fake = (sql: string): Diagnostic[] => (sql === "SELECT changed" ? [error(7, "Expected one of: new")] : [error(7)]);
  const report = compare(live, fake, "test", reference);
  assert.deepEqual(report.versionGaps.map((c) => [c.sql, c.referenceVerdict]), [["SELECT changed", "absent from the stored labels"]]);
  assert.equal(report.metrics.positionCompared, 1);
  assert.equal(report.metrics.messageMatch, 1);
  // With the labels of the same build, the difference is a message mismatch, not a version gap.
  reference.header.gitHash = "release";
  const same = compare(live, fake, "test", reference);
  assert.equal(same.versionGaps.length, 0);
  assert.equal(same.metrics.messageMatch, 0.5);
});

test("converts ClickHouse byte positions to UTF-16 offsets", () => {
  assert.equal(utf16Offset("SELECT 1", 1), 0);
  assert.equal(utf16Offset("SELECT 'é', (", 14), 12);
  assert.equal(utf16Offset("SELECT '😀' x", 15), 12);
});

test("groups statements by their leading keywords", () => {
  assert.equal(statementKind("select 1"), "SELECT");
  assert.equal(statementKind("CREATE TABLE t (a Int8)"), "CREATE TABLE");
  assert.equal(statementKind("(SELECT 1)"), "(");
});

test("error signatures blank out names and numbers", () => {
  assert.equal(signature("Expected one of: 'x', column 12"), "Expected one of: '…', column N");
});

test("errorSummary keeps the part of a ClickHouse error that check() reports", () => {
  assert.equal(
    errorSummary("Syntax error (query): failed at position 11 (end of query): . Expected one of: token, OR"),
    "Expected one of: token, OR",
  );
  assert.equal(
    errorSummary("Syntax error: failed at position 1 (SELEC): SELEC 1. Maybe you meant: SELECT. Expected one of: Query"),
    "Maybe you meant: SELECT. Expected one of: Query",
  );
  assert.equal(errorSummary("Single quoted string is not closed: Syntax error: failed at position 8 ('abc): 'abc. "), "Single quoted string is not closed");
  assert.equal(
    errorSummary("Syntax error: failed at position 10 (end of query): (1. Unmatched parentheses: '(' at position 8 is never closed"),
    "Unmatched parentheses: '(' at position 8 is never closed",
  );
  // With nothing expected, only where it failed, which check() reports as "Syntax error".
  assert.equal(errorSummary("Syntax error: failed at position 11 ()): ) SELECT 1"), "Syntax error");
  assert.equal(errorSummary("Syntax error (query): failed at position 3 (x) (line 2, col 1): x)"), "Syntax error");
  assert.equal(errorSummary("Syntax error: failed at position 3 (y): y"), "Syntax error");
  assert.equal(errorSummary("ADMIN OPTION should be specified for roles"), "ADMIN OPTION should be specified for roles");
});

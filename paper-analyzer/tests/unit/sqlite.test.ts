import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";

describe("better-sqlite3", () => {
  it("opens an in-memory database and round-trips a row", () => {
    const db = new Database(":memory:");
    db.exec("create table t (id integer primary key, v text)");
    db.prepare("insert into t (v) values (?)").run("논문");
    expect(db.prepare("select v from t").get()).toEqual({ v: "논문" });
    db.close();
  });
});

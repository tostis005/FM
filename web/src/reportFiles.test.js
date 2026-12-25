import test from "node:test";
import assert from "node:assert/strict";
import {csv} from "./reportFiles.js";
test("CSV conserva CN, negativos, comillas y neutraliza fórmulas",()=>{
 const s=csv([["CN","Importe","Texto"],["001234",-3,'A;"B"'],["=1+2",0,null]]);
 assert.ok(s.includes('"001234";"-3";"A;""B"""'));
 assert.ok(s.includes("'=1+2"));
});
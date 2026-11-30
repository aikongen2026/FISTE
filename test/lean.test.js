"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const root=path.join(__dirname,"..");const read=p=>fs.readFileSync(path.join(root,p),"utf8");
test("Lean Mistra-style layout is present",()=>{const h=read("public/index.html"),a=read("public/app.js");assert.match(h,/selectedZoneCard/);assert.match(h,/10 beste punkter/);assert.match(h,/compact-panel/);assert.match(a,/map\.on\('click'/);assert.match(a,/selectedZoneId/);assert.match(a,/\.slice\(0,10\)/);});
test("Version matches package appRevision",()=>{assert.ok(read("public/index.html").includes("REV "+require("../package.json").appRevision));});

test("REV43 focused map menu",()=>{const h=read("public/index.html");for(const x of ["Turkart","Terrengskygge","Standardkart","Hybrid"])assert.doesNotMatch(h,new RegExp('>'+x));assert.match(h,/Fiskekart – dybder/);});

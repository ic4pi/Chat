// Is the app the Code Space wrote complete? Missing files, undeclared packages, and the manifest that fixes them.
import assert from 'node:assert/strict';
import { analyzeProject, planFixes, missingFilesMessage, importSpecifiers, packageNameOf, resolvesLocally } from '../lib/code-completeness.js';

// --- reading imports
assert.deepEqual(importSpecifiers(`import a from 'x'; import {b} from "y/z"; import 'side'; export * from './e'; export {q} from "r";
const c = require('cc'); const d = await import('dd'); // import nope from 'commented'
/* import also from 'blocked' */`).sort(), ['./e', 'cc', 'dd', 'r', 'side', 'x', 'y/z']);
assert.equal(packageNameOf('lodash/fp'), 'lodash');
assert.equal(packageNameOf('@scope/pkg/sub/path'), '@scope/pkg');
assert.equal(packageNameOf('react'), 'react');

// --- local resolution: extensions, index files, TypeScript's ".js means .ts"
{
  const set = new Set(['src/util.js', 'src/dir/index.ts', 'src/Button.ts', 'src/data.json', 'src/styles.css']);
  assert.ok(resolvesLocally(set, 'src/app.js', './util'));
  assert.ok(resolvesLocally(set, 'src/app.js', './dir'));
  assert.ok(resolvesLocally(set, 'src/app.js', './Button.js'), 'x.js resolves to x.ts');
  assert.ok(resolvesLocally(set, 'src/app.js', './data.json'));
  assert.ok(resolvesLocally(set, 'src/app.js', './styles.css'));
  assert.ok(!resolvesLocally(set, 'src/app.js', './missing'));
  assert.ok(resolvesLocally(set, 'src/a/b.js', '../util'));
}

// --- a half-built Express app: no manifest, a missing route file, undeclared packages
{
  const files = {
    'server.js': `import express from 'express';\nimport cors from 'cors';\nimport 'dotenv/config';\nimport fs from 'node:fs';\nimport { readFile } from 'fs/promises';\nimport api from './routes/api.js';\nconst app = express();\napp.use(cors(), api);\napp.listen(3000);`,
    'public/index.html': '<!doctype html><title>x</title><link rel="stylesheet" href="/style.css"><script src="/app.js"></script><img src="/img/logo.png">',
    'public/style.css': 'body{}', 'public/app.js': 'console.log(1)',
  };
  const r = analyzeProject(files);
  assert.equal(r.ok, false);
  assert.deepEqual(r.node.missing.map((m) => m.name).sort(), ['cors', 'dotenv', 'express']);
  assert.ok(r.node.missing.every((m) => !m.dev));
  assert.deepEqual(r.missingFiles.map((m) => `${m.from}→${m.ref}`).sort(), ['public/index.html→/img/logo.png', 'server.js→./routes/api.js'], 'the unwritten route file and the missing image; the real css and js are fine');
  assert.equal(r.node.manifest, false);

  const plan = planFixes(files, r, { projectName: 'My Cool App' });
  assert.equal(plan.files.length, 1);
  const pkg = JSON.parse(plan.files[0].content);
  assert.equal(pkg.name, 'my-cool-app'); assert.equal(pkg.private, true);
  assert.deepEqual(Object.keys(pkg.dependencies), ['cors', 'dotenv', 'express'], 'sorted');
  assert.equal(pkg.dependencies.express, 'latest', 'a version is never invented: no registry answer means "latest"');
  assert.deepEqual(pkg.scripts, { start: 'node server.js' });
  const withVersions = JSON.parse(planFixes(files, r, { versions: { express: '4.19.2', cors: '2.8.5', dotenv: '16.4.5' } }).files[0].content);
  assert.equal(withVersions.dependencies.express, '^4.19.2');
  assert.ok(plan.summary[0].startsWith('Created package.json'));

  const msg = missingFilesMessage(r);
  assert.match(msg, /server\.js imports "\.\/routes\/api\.js"/); assert.match(msg, /links to "\/img\/logo\.png"/);
  assert.match(msg, /Do not ask the user/);
}

// --- an existing manifest is extended, never replaced
{
  const files = {
    'package.json': JSON.stringify({ name: 'shop', version: '2.1.0', scripts: { start: 'node index.js', test: 'node t.js' }, dependencies: { express: '^4.0.0' } }),
    'index.js': `const express = require('express'); const _ = require('lodash'); const x = require('./lib/x');`,
    'lib/x.js': 'module.exports = 1',
    'test/a.test.js': `const assert = require('assert'); const sinon = require('sinon');`,
  };
  const r = analyzeProject(files);
  assert.deepEqual(r.node.missing.map((m) => `${m.name}:${m.dev ? 'dev' : 'prod'}`).sort(), ['lodash:prod', 'sinon:dev']);
  const pkg = JSON.parse(planFixes(files, r, { versions: { lodash: '4.17.21', sinon: '17.0.1' } }).files[0].content);
  assert.equal(pkg.name, 'shop'); assert.equal(pkg.version, '2.1.0');
  assert.deepEqual(pkg.scripts, { start: 'node index.js', test: 'node t.js' }, 'scripts untouched');
  assert.equal(pkg.dependencies.express, '^4.0.0'); assert.equal(pkg.dependencies.lodash, '^4.17.21');
  assert.equal(pkg.devDependencies.sinon, '^17.0.1', 'test-only imports go to devDependencies');
}

// --- a Vite + React app
{
  const files = {
    'index.html': '<div id="root"></div><script type="module" src="/src/main.jsx"></script>',
    'src/main.jsx': `import React from 'react';\nimport ReactDOM from 'react-dom/client';\nimport App from './App.jsx';\nimport './index.css';`,
    'src/App.jsx': `import { useState } from 'react';\nimport Header from './components/Header';\nexport default function App(){ return null }`,
    'vite.config.js': `import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });`,
  };
  const r = analyzeProject(files);
  assert.deepEqual(r.missingFiles.map((m) => m.ref).sort(), ['./components/Header', './index.css'], 'the two files the app imports but never got');
  assert.deepEqual(r.node.missing.map((m) => `${m.name}:${m.dev ? 'dev' : 'prod'}`).sort(), ['@vitejs/plugin-react:dev', 'react-dom:prod', 'react:prod', 'vite:dev']);
  const pkg = JSON.parse(planFixes(files, r).files[0].content);
  assert.deepEqual(pkg.scripts, { dev: 'vite', build: 'vite build', preview: 'vite preview' });
}

// --- local aliases are not packages
{
  const files = {
    'src/app.ts': `import B from 'components/Button';\nimport u from '@/lib/u';\nimport v from '~/v';\nimport w from '#internal';\nimport x from 'https://cdn.example.com/x.js';`,
    'src/components/Button.tsx': 'export default 1',
  };
  const r = analyzeProject(files);
  assert.deepEqual(r.node.missing, [], 'a baseUrl-style import that resolves under src/, and @/ ~/ # https: specifiers, are not packages');
  assert.deepEqual(r.missingFiles, []);
}

// --- a plain static site is complete and gets no manifest
{
  const files = { 'index.html': '<link rel="stylesheet" href="style.css"><script src="app.js"></script><a href="about.html">x</a>', 'style.css': 'a{}', 'app.js': `document.title='x'`, 'about.html': '<p>hi</p>' };
  const r = analyzeProject(files);
  assert.equal(r.ok, true);
  assert.deepEqual(planFixes(files, r).files, [], 'nothing to add: no package.json for a static page');
}
// a browser import map covers its own packages
assert.deepEqual(analyzeProject({ 'index.html': '<script type="importmap">{"imports":{"react":"https://esm.sh/react","react-dom/client":"https://esm.sh/react-dom/client"}}</script><script type="module" src="main.js"></script>', 'main.js': `import React from 'react'; import {createRoot} from 'react-dom/client';` }).node.missing, []);

// --- ES module syntax without "type": "module" is flagged (Node refuses to run it)
{
  const esm = { 'package.json': '{"name":"a","dependencies":{"express":"^4"}}', 'server.js': `import express from 'express';\nexport const x = 1;` };
  assert.match(analyzeProject(esm).warnings[0], /type": "module"/);
  assert.equal(analyzeProject({ ...esm, 'package.json': '{"name":"a","type":"module","dependencies":{"express":"^4"}}' }).warnings.length, 0);
  assert.equal(analyzeProject({ ...esm, 'package.json': '{"name":"a","dependencies":{"express":"^4","vite":"^5"}}' }).warnings.length, 0, 'a bundler handles ES modules');
}

// --- a broken manifest is reported and left alone
{
  const files = { 'package.json': '{ not json', 'a.js': `import x from 'left-pad';` };
  const r = analyzeProject(files);
  assert.ok(r.warnings.some((w) => /not valid JSON/.test(w)));
  const plan = planFixes(files, r);
  assert.deepEqual(plan.files, []); assert.match(plan.summary[0], /left alone/);
}

// --- Python
{
  const files = {
    'app.py': `import os, json\nimport requests\nfrom flask import Flask\nimport yaml\nfrom PIL import Image\nimport helpers\nfrom utils.text import clean\nfrom . import sibling\n# import numpy`,
    'helpers.py': 'x = 1', 'utils/__init__.py': '', 'utils/text.py': 'def clean(): pass',
  };
  const r = analyzeProject(files);
  assert.deepEqual(r.python.missing.map((m) => m.pip).sort(), ['Pillow', 'PyYAML', 'flask', 'requests'], 'stdlib, local modules and comments are not packages; import names map to pip names');
  const plan = planFixes(files, r, { versions: { 'py:flask': '3.0.3', 'py:requests': '2.32.3' } });
  assert.equal(plan.files[0].path, 'requirements.txt');
  const lines = plan.files[0].content.trim().split('\n');
  assert.ok(lines.includes('flask==3.0.3') && lines.includes('requests==2.32.3') && lines.includes('Pillow') && lines.includes('PyYAML'));

  const withReq = analyzeProject({ ...files, 'requirements.txt': '# deps\nflask==3.0.0\nrequests>=2\n' });
  assert.deepEqual(withReq.python.missing.map((m) => m.pip).sort(), ['Pillow', 'PyYAML'], 'what is declared is not re-added (extras, versions and comments handled)');
  const merged = planFixes({ ...files, 'requirements.txt': '# deps\nflask==3.0.0\nrequests>=2\n' }, withReq).files[0].content;
  assert.ok(merged.startsWith('# deps\nflask==3.0.0\nrequests>=2\n') && merged.includes('Pillow'), 'existing lines are kept in order');
  assert.equal(analyzeProject({ ...files, 'requirements.txt': 'flask\nrequests\nPillow\nPyYAML\n' }).python.missing.length, 0);
  assert.match(planFixes({ ...files, 'pyproject.toml': '[project]\ndependencies = ["flask"]' }, analyzeProject({ ...files, 'pyproject.toml': '[project]\ndependencies = ["flask"]' })).summary[0], /pyproject\.toml is missing/);
}

// --- vendored and build folders are ignored
{
  const files = { 'index.js': `console.log(1)`, 'node_modules/foo/index.js': `require('bar'); require('./nope')`, 'dist/bundle.js': `import x from 'zzz'` };
  assert.equal(analyzeProject(files).ok, true);
}
assert.equal(analyzeProject({}).ok, true);

console.log('code completeness checks passed');

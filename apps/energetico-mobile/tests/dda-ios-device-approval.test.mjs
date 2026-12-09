import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = '../ios/App/App/';

test('the iOS target exposes the DDA device approval plugin and Face ID purpose', () => {
  const controller = read(app + 'EnergeticoBridgeViewController.swift');
  const info = read(app + 'Info.plist');
  const project = read('../ios/App/App.xcodeproj/project.pbxproj');
  assert.match(controller, /registerPluginInstance\(DdaDeviceApprovalPlugin\(\)\)/);
  assert.match(info, /<key>NSFaceIDUsageDescription<\/key>\s*<string>[^<]+<\/string>/);
  assert.match(project, /PBXSourcesBuildPhase[\s\S]+DdaDeviceApprovalPlugin\.swift in Sources/);
});

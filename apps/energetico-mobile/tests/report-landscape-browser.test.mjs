import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {JSDOM} from 'jsdom';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';

test('clique na barra do GANTT abre profissões e expande pessoas em retrato, paisagem e desktop',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  for(const [width,height] of [[390,844],[844,390],[1365,1000]]) {
   const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?gantt&gantt-detail`;
   const {stdout}=await runBrowserLayout(browser,{width,height,url});
   const dom=new JSDOM(stdout);
   try {
    const detail=JSON.parse(dom.window.document.documentElement.dataset.detail);
    assert.ok(detail.barReachable&&detail.fits&&!detail.overflow&&detail.closed&&detail.graphOpen,JSON.stringify(detail));
    assert.ok(detail.controls.every(Boolean),JSON.stringify(detail));
    assert.deepEqual(detail.selection,{branch:'004 - EDIFÍCIO XAVANTE',activityIds:['1']});
    assert.deepEqual(detail.rows,[['JOÃO SILVA','2','19/06/2026','20/06/2026'],['JOSÉ SANTOS','1','20/06/2026','20/06/2026']]);
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});

test('GANTT abre na horizontal e ocupa toda a altura, incluindo o fundo da área segura',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  for(const [width,height,safeAreaInsets,expectedBottomInset] of [
   [390,844,{top:59,bottom:34,left:11,right:23},11],
   [844,390,{top:0,bottom:21,left:59,right:59},21],
   [1365,1000,undefined,0],
  ]) {
   const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?gantt`;
   const {stdout}=await runBrowserLayout(browser,{width,height,safeAreaInsets,url});
   const dom=new JSDOM(stdout);
   try {
    const layout=JSON.parse(dom.window.document.documentElement.dataset.layout);
    assert.equal(layout.portrait,height>width);
    assert.equal(layout.rotated,height>width);
    assert.ok(Math.abs(layout.height-Math.min(width,height))<1,JSON.stringify(layout));
    assert.ok(Math.abs(layout.bottomInset-expectedBottomInset)<1,JSON.stringify(layout));
    assert.ok(layout.closeReachable&&layout.closed,JSON.stringify(layout));
    assert.equal(layout.namesOnly,true);
    assert.equal(layout.activityCount,2);
    assert.equal(layout.toggleWidth,32);
    assert.ok(layout.labelWidth>=260&&layout.labelWidth<=300&&layout.clustersFit&&layout.noTodos,JSON.stringify(layout));
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});

test('portrait phone reports fill physical width sideways and keep top and bottom dismissal gaps',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  const sizes=[];
  for(const [width,height] of [[390,844],[844,390]]) {
   const {stdout}=await runBrowserLayout(browser,{width,height,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?controls`});
   const dom=new JSDOM(stdout);
   try {
    const result=JSON.parse(dom.window.document.documentElement.dataset.layout);
    sizes.push(result.panelSize);
    assert.equal(result.arrows.length,2);
    assert.ok(result.arrows.every(arrow=>arrow.visible&&arrow.hit&&arrow.width>=44&&arrow.height>=44),JSON.stringify(result));
    assert.deepEqual(result.navigated,['open-provision-report','open-management-report']);
    assert.equal(result.closedByX,true);
    if(result.portrait) {
     assert.ok(Math.abs(result.gaps.left)<1&&Math.abs(result.gaps.right)<1,'portrait report must fill the physical X axis: '+JSON.stringify(result));
     assert.ok(result.gaps.top>=7&&result.gaps.bottom>=7,'portrait report must leave tappable top and bottom borders: '+JSON.stringify(result));
     const matrix=result.transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(',').map(Number);
     assert.ok(matrix&&Math.abs(matrix[1]-1)<.001&&Math.abs(matrix[2]+1)<.001,'portrait report must be sideways: '+JSON.stringify(result));
     assert.equal(result.outsideIsBackdrop,true);
     assert.equal(result.closedOutside,true);
    }
   }finally{dom.window.close();}
  }
  assert.deepEqual(sizes[0],sizes[1],'turning the phone must not reflow the report panel');
 }finally{await server.close();}
});

test('contractor filters keep their landscape row on a portrait phone',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  for(const [width,height]of [[390,844],[844,390]]) {
   const {stdout}=await runBrowserLayout(browser,{width,height,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?contractor`});
   const dom=new JSDOM(stdout);
   try {
    const layout=JSON.parse(dom.window.document.documentElement.dataset.layout);
    assert.equal(layout.columns,7,JSON.stringify(layout));
    assert.equal(layout.sameRow,true,JSON.stringify(layout));
    assert.equal(layout.reads,1);
    assert.equal(layout.closeCount,1);
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});

test('sideways portrait keeps controls and expanded picker within physical safe areas',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  const insets={top:59,bottom:34,left:11,right:23};
  const {stdout}=await runBrowserLayout(browser,{width:390,height:844,safeAreaInsets:insets,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?safearea`});
  const dom=new JSDOM(stdout);
  try {
   const layout=JSON.parse(dom.window.document.documentElement.dataset.layout);
   assert.ok(layout.controls.length>=10,'measure the actual visible report controls');
   assert.ok(layout.dialog.top>=insets.top-1&&layout.dialog.bottom<=844-insets.bottom+1,'portrait report keeps physical top and bottom free');
   assert.ok(Math.abs(layout.dialog.left)<1&&Math.abs(layout.dialog.right-390)<1,'portrait report fills physical X');
   for(const bounds of [layout.popup,...layout.controls]) {
    assert.ok(bounds.left>=insets.left-1&&bounds.right<=390-insets.right+1,JSON.stringify({bounds,layout}));
    assert.ok(bounds.top>=insets.top-1&&bounds.bottom<=844-insets.bottom+1,JSON.stringify({bounds,layout}));
   }
   assert.equal(layout.reads,1);
  }finally{dom.window.close();}
 }finally{await server.close();}
});

test('attendance summary shows the daily table under the indicators and dismisses from portrait borders',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try {
  await server.listen();
  for(const [width,height] of [[320,568],[390,844],[844,390],[1365,768]]) {
   const {stdout}=await runBrowserLayout(browser,{width,height,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/report-landscape.html?attendance`});
   const dom=new JSDOM(stdout);
   try {
    const layout=JSON.parse(dom.window.document.documentElement.dataset.layout);
    assert.equal(layout.hasSummary,true,JSON.stringify(layout));
    assert.equal(layout.dailyFollowsMetrics,true,JSON.stringify(layout));
    assert.equal(layout.dailyHeaderVisible,true,JSON.stringify(layout));
    assert.equal(layout.dailyFits,true,JSON.stringify(layout));
    if(layout.portrait) {
     assert.ok(Math.abs(layout.bounds.left)<1&&Math.abs(layout.bounds.right-width)<1,JSON.stringify(layout));
     assert.ok(layout.bounds.top>=7&&layout.bounds.bottom<=height-7,JSON.stringify(layout));
     assert.equal(layout.topIsBackdrop,true);
     assert.equal(layout.bottomIsBackdrop,true);
     assert.equal(layout.closedTop,true);
     assert.equal(layout.closedBottom,true);
    } else {
     assert.ok(layout.bounds.left>0&&layout.bounds.right<width,JSON.stringify(layout));
    }
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});

test('iPhone landscape reports use the space beside the rounded corners and keep the X accessible',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 const userAgent='Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15';
 try {
  await server.listen();
  for(const [safeAreaInsets,cameraRight] of [[{left:59,right:59,top:0,bottom:21},false],[undefined,false],[{left:59,right:59,top:0,bottom:21},true]]) {
   const url='http://127.0.0.1:'+server.httpServer.address().port+'/tests/fixtures/report-landscape.html?contractor'+(cameraRight?'&camera-right':'');
   const {stdout}=await runBrowserLayout(browser,{width:852,height:393,userAgent,mobile:true,safeAreaInsets,url});
   const dom=new JSDOM(stdout);
   try {
    const layout=JSON.parse(dom.window.document.documentElement.dataset.layout);
    assert.equal(layout.cutout,cameraRight?'right':'left');
    assert.equal(layout.panel.left,cameraRight?30:68,JSON.stringify(layout));
    assert.equal(852-layout.panel.right,cameraRight?68:30,JSON.stringify(layout));
    assert.ok(layout.closeReachable&&layout.sameRow,JSON.stringify(layout));
    assert.ok(layout.close.right<=layout.panel.right&&layout.close.top>=layout.panel.top,JSON.stringify(layout));
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});

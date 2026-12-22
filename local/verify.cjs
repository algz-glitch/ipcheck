'use strict';
// IPCheck local. Only fixed, anonymous HTTPS requests. No cookies or saved results.
const https = require('node:https');
const { spawn } = require('node:child_process');
const core = require('../src/platform-core.js');
const { paths, classify } = core;
const names = ['ChatGPT','Claude','Gemini','Netflix','YouTube Premium','Spotify'];
const labels = {
  blocked:'未解锁 · 站点明确限制地区', challenge:'待人机验证', auth:'需要登录',
  limit:'平台限流', rejected:'访问被拒，原因未确认', offline:'连接失败', timeout:'连接超时',
  unknown:'缺少可验证的功能信号', chat:'提供对话入口', catalog:'提供当地注册与订阅', offer:'提供 Premium 套餐',
  redirect:'跳转待核实', unavailable:'服务异常'
};
function get(url, signal) {
  return new Promise((resolve,reject)=>{
    const req=https.get(url,{signal,agent:false,maxHeaderSize:131072,
      headers:{'Accept':'text/html,application/xhtml+xml,text/plain','Accept-Language':'en-US,en;q=0.8',
        'Accept-Encoding':'identity','Cache-Control':'no-cache'}},res=>{
      const {statusCode:code,headers}=res;
      const response={code,doc:'',challenge:headers['cf-mitigated']==='challenge',to:headers.location||'',url};
      if(response.challenge||code>=300&&code<400){
        resolve(response);res.destroy();return;
      }
      let size=0;const chunks=[];
      res.on('error',reject);
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>4*1024*1024){reject(Error('size'));res.destroy();return}
        chunks.push(chunk);
      });
      res.on('end',()=>resolve({...response,doc:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);
  });
}
function check(index,request=get,signal=AbortSignal.timeout(14500)){
  return core.check(index,request,signal);
}
function encode(rows){
  return 'IPC2-'+Buffer.from(JSON.stringify([Math.floor(Date.now()/1000),rows])).toString('base64url');
}
function resultUrl(code){
  return 'https://ipck.top/?auto=0#verify='+code;
}
async function main(){
  console.log('IPCheck | 匿名检测 6 个平台。只检查当前设备的网络，不使用浏览器登录状态。');
  const rows=await Promise.all(paths.map((_,i)=>check(i)));
  rows.forEach(([state,country],i)=>console.log(names[i].padEnd(18),country||'--',labels[state]));
  console.log('地区与套餐入口不保证账号可用。登录后的使用或会员状态需另行核验。');
  const code=encode(rows);
  if(process.argv.includes('--open')&&process.platform==='win32'){
    const dest=resultUrl(code);
    const path=require('node:path');
    const file=path.join(process.env.SystemRoot,'explorer.exe');
    spawn(file,[dest],{windowsHide:true,stdio:'ignore',detached:true}).on('error',()=>console.error('请在本机自检页导入下面的结果码。')).unref();
  }
  if(!process.argv.includes('--summary'))console.log('\nIPCheck · 本机自检 · 导入结果码\n'+code);
}
if(require.main===module)main().catch(()=>{console.error('无法完成检测。');process.exitCode=1});
module.exports={paths,labels,check,classify,encode,resultUrl};

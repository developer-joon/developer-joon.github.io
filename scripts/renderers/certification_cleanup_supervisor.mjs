import {spawn} from 'node:child_process'
import process from 'node:process'

const MAX_REQUEST=128*1024*1024
const MAX_STATUS_BYTES=1024

function signalGroup(pid,signal){try{process.kill(-pid,signal)}catch(error){if(error.code!=='ESRCH')throw error}}

export async function superviseCleanup({helper,request,expectedOwner,expectedRoles,expectedControl,parentFd,deadlineMs=30_000,termGraceMs=250,env={},onEscalation=()=>{}}){
  let input,authority
  try{input=Buffer.from(JSON.stringify(request));authority=JSON.stringify({owner:expectedOwner,roles:expectedRoles,control:expectedControl})}catch{return 'rejected'}
  if(input.length===0||input.length>MAX_REQUEST||authority.length===0||authority.length>4096)return 'rejected'
  let child
  try{
    child=spawn('/usr/bin/python3',[helper,authority],{
      detached:true,
      env:{PATH:'/usr/bin:/bin',LANG:'C',...env},
      stdio:['pipe','pipe','pipe',parentFd],
    })
  }catch{return 'indeterminate'}
  let outputBytes=0,malformed=false,timedOut=false,termTimer,killTimer,hardTimer
  const consume=chunk=>{outputBytes+=chunk.length;if(outputBytes>MAX_STATUS_BYTES){malformed=true;signalGroup(child.pid,'SIGKILL')}}
  child.stdout.on('data',consume);child.stderr.on('data',consume)
  const closed=new Promise(resolve=>{
    child.once('error',()=>resolve({code:null,signal:'ERROR'}))
    child.once('close',(code,signal)=>resolve({code,signal}))
  })
  child.stdin.on('error',()=>{})
  child.stdin.end(input)
  termTimer=setTimeout(()=>{
    timedOut=true
    try{onEscalation('SIGTERM');signalGroup(child.pid,'SIGTERM')}catch{malformed=true}
    killTimer=setTimeout(()=>{try{onEscalation('SIGKILL');signalGroup(child.pid,'SIGKILL')}catch{malformed=true}},termGraceMs)
  },deadlineMs)
  hardTimer=setTimeout(()=>{malformed=true;try{signalGroup(child.pid,'SIGKILL')}catch{}},deadlineMs+termGraceMs+500)
  const result=await closed
  clearTimeout(termTimer);clearTimeout(killTimer);clearTimeout(hardTimer)
  child.stdin.destroy();child.stdout.destroy();child.stderr.destroy()
  if(timedOut||malformed||result.signal!==null||outputBytes!==0)return 'indeterminate'
  if(result.code===0)return 'cleaned'
  if(result.code===12)return 'rejected'
  if(result.code===13)return 'indeterminate'
  return 'indeterminate'
}

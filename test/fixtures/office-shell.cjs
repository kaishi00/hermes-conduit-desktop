const {app,BrowserWindow,session}=require('electron')
app.commandLine.appendSwitch('disable-gpu')
let win
app.whenReady().then(()=>{
 session.defaultSession.webRequest.onBeforeRequest((r,done)=>done({cancel:!r.url.startsWith(process.env.OFFICE_FIXTURE_URL)&&!r.url.startsWith('data:')&&!r.url.startsWith('blob:')}))
 win=new BrowserWindow({show:true,width:1250,height:850,webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true}})
 win.loadURL(process.env.OFFICE_FIXTURE_URL)
})

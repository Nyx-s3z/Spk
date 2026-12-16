// Spark Web's browser-side IDE.
(() => {
  const $=id=>document.getElementById(id);
  const code=$("code"),colors=$("colors"),output=$("output"),frame=$("site"),terminal=$("command");
  let currentName="untitled.spk",dirty=false,engine=null,lastElement=null,stack=[],waitingForInput=null,runVersion=0;
  const keywords={let:"vars",var:"vars",print:"output",ask:"output",if:"flow",else:"flow",while:"flow",repeat:"flow",is:"flow",not:"flow",and:"flow",or:"flow",func:"func",return:"func",window:"elements",page:"elements",title:"elements",heading:"elements",text:"elements",image:"elements",link:"elements",input:"elements",container:"elements",button:"elements",on:"behavior",click:"behavior",background:"styling",style:"styling"};
  const escapeHTML=v=>String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  function paint(){
    const parts=code.value.split(/(#.*|"[^"\n]*"?|\b\w+\b)/g);
    colors.innerHTML=parts.map(part=>{const kind=part.startsWith("#")?"com":part.startsWith('"')?"str":/^\d+(\.\d+)?$/.test(part)?"num":keywords[part]||"";return kind?'<span class="'+kind+'">'+escapeHTML(part)+'</span>':escapeHTML(part);}).join("")+"\n";
    colors.scrollTop=code.scrollTop;colors.scrollLeft=code.scrollLeft;
  }
  function log(message){output.textContent+=String(message)+"\n";output.scrollTop=output.scrollHeight;}
  function clearPreview(){const doc=frame.contentDocument;if(!doc?.body)return;doc.body.replaceChildren();doc.body.style.cssText="font-family:Segoe UI,Arial,sans-serif;padding:24px;margin:0;min-height:100vh;box-sizing:border-box";stack=[doc.body];lastElement=null;}
  function draw({what,value,id,url,action,property}){
    const doc=frame.contentDocument;if(!doc)return;
    if(what==="page"){doc.title=value;clearPreview();return;}
    if(what==="window"||what==="title"){doc.title=value;return;}
    if(what==="container"){if(action==="start"){const box=doc.createElement("div");box.style.cssText="padding:16px;margin:12px 0;border:1px solid #ccd2dc;border-radius:10px";stack[stack.length-1].append(box);stack.push(box);}else if(stack.length>1)stack.pop();return;}
    if(what==="style"){if(lastElement)lastElement.style.setProperty(property,value);return;}
    if(what==="background"){doc.body.style.background=value;return;}
    let item;
    if(what==="heading")item=doc.createElement("h1");else if(what==="text")item=doc.createElement("p");else if(what==="button")item=doc.createElement("button");else if(what==="image"){item=doc.createElement("img");item.src=value;item.alt="Spark image";item.style.maxWidth="100%";}else if(what==="link"){item=doc.createElement("a");item.href=url;item.target="_blank";item.rel="noopener noreferrer";item.textContent=value;}else if(what==="input"){item=doc.createElement("input");item.placeholder=value;item.type="text";item.style.cssText="padding:10px;border:1px solid #aaa;border-radius:6px";}else return;
    if(!["image","link","input"].includes(what))item.textContent=value;
    if(what==="button")item.style.cssText="font-size:15px;padding:10px 18px;margin:6px 0;border:0;border-radius:7px;background:#2563eb;color:white;cursor:pointer";
    if(id!==undefined)item.dataset.sparkId=String(id);
    stack[stack.length-1].append(item);lastElement=item;
  }
  frame.addEventListener("load",()=>{clearPreview();frame.contentDocument.addEventListener("click",async event=>{const target=event.target.closest("[data-spark-id]");if(!target||!engine)return;try{await engine.runClick(Number(target.dataset.sparkId));}catch(error){log("Error: "+error.message);}});});
  frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><title>Spark Preview</title></head><body></body></html>';
  function ask(question){
    log(question);terminal.placeholder="Type your answer and press Enter…";terminal.focus();
    return new Promise(resolve=>{waitingForInput=answer=>{waitingForInput=null;terminal.placeholder="Type a terminal command (try /help)…";resolve(answer!==""&&!Number.isNaN(Number(answer))?Number(answer):answer);};});
  }
  function stop(){runVersion++;engine=null;$("run").classList.remove("running");if(waitingForInput){waitingForInput("");}}
  async function run(){
    stop();const thisRun=runVersion;output.textContent="";clearPreview();log("$ spark run");
    try{
      const result=await SparkCore.execute(code.value,{print:log,ask,draw,shouldStop:()=>thisRun!==runVersion});
      if(thisRun!==runVersion)return;
      engine=result;$("run").classList.add("running");log("[Spark program finished]");
    }catch(error){if(thisRun!==runVersion)return;log("Error: "+error.message);if(error.at!==undefined)log("Line "+(code.value.slice(0,error.at).split("\n").length));}
  }
  function updateName(){$("filename").textContent=currentName+(dirty?" •":"");}
  function newFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;code.value="";currentName="untitled.spk";dirty=false;updateName();paint();stop();clearPreview();output.textContent="New Spark file.\n";}
  function openFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;$("openFile").click();}
  $("openFile").addEventListener("change",async event=>{const file=event.target.files[0];if(!file)return;code.value=await file.text();currentName=file.name;dirty=false;updateName();paint();stop();event.target.value="";});
  function saveFile(){const blob=new Blob([code.value],{type:"text/plain;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=currentName.endsWith(".spk")?currentName:currentName+".spk";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);dirty=false;updateName();log("[Downloaded "+a.download+"]");}
  async function terminalCommand(value){
    const command=value.trim();
    if(!command)return;
    if(command==="/help"){log("Terminal commands: /help, /clear, /run, /stop. You can also type Spark statements, e.g. print \"Hello!\"");return;}
    if(command==="/clear"){output.textContent="";return;}
    if(command==="/run"){run();return;}
    if(command==="/stop"){stop();log("[Stopped]");return;}
    log("> "+command);
    try{
      const result=await SparkCore.execute(command,{print:log,ask,draw,shouldStop:()=>false});
      engine=result;
    }catch(error){log("Error: "+error.message);}
  }
  terminal.addEventListener("keydown",event=>{
    if(event.key!=="Enter")return;event.preventDefault();const value=terminal.value;terminal.value="";
    if(waitingForInput){log("> "+value);const resolve=waitingForInput;waitingForInput=null;terminal.placeholder="Type a terminal command (try /help)…";resolve(value);}
    else terminalCommand(value);
  });
  $("new").onclick=newFile;$("open").onclick=openFile;$("save").onclick=saveFile;$("run").onclick=run;$("stop").onclick=()=>{stop();log("[Stopped]");};
  $("helpBtn").onclick=()=>$("help").hidden=false;$("docsShortcut").onclick=()=>$("help").hidden=false;$("closeHelp").onclick=()=>$("help").hidden=true;
  code.addEventListener("input",()=>{dirty=true;updateName();paint();});
  code.addEventListener("scroll",()=>{colors.scrollTop=code.scrollTop;colors.scrollLeft=code.scrollLeft;});
  code.addEventListener("keydown",event=>{if(event.key==="Tab"){event.preventDefault();const start=code.selectionStart,end=code.selectionEnd;code.setRangeText("  ",start,end,"end");code.dispatchEvent(new Event("input"));}});
  document.addEventListener("keydown",event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="s"){event.preventDefault();saveFile();}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="o"){event.preventDefault();openFile();}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="f"){event.preventDefault();$("help").hidden=false;}if(event.key==="F5"){event.preventDefault();run();}if(event.key==="Escape")$("help").hidden=true;});
  paint();updateName();terminal.placeholder="Type a terminal command (try /help)…";clearPreview();
})();

// Spark Web's browser-side IDE.
(() => {
  const $=id=>document.getElementById(id);
  const code=$("code"),output=$("output"),frame=$("site"),terminal=$("command");
  let currentName="untitled.spk",dirty=false,engine=null,terminalEngine=null,lastElement=null,stack=[],waitingForInput=null,runVersion=0;
  const terminalSession=SparkCore.createSession();
  const keywords={let:"vars",var:"vars",print:"output",ask:"output",if:"flow",else:"flow",while:"flow",repeat:"flow",is:"flow",not:"flow",and:"flow",or:"flow",func:"func",return:"func",window:"elements",page:"elements",title:"elements",heading:"elements",text:"elements",image:"elements",link:"elements",input:"elements",container:"elements",button:"elements",on:"behavior",click:"behavior",background:"styling",style:"styling",color:"styling",size:"styling",font:"styling",align:"styling",round:"styling"};
  const escapeHTML=v=>String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  function readSource(){return code.textContent.replace(/\u00a0/g," ");}
  function caretOffset(){
    const selection=document.getSelection();
    if(!selection||!selection.anchorNode||!code.contains(selection.anchorNode))return null;
    const range=document.createRange();range.selectNodeContents(code);
    range.setEnd(selection.anchorNode,selection.anchorOffset);
    return range.toString().length;
  }
  function restoreCaret(offset){
    if(offset===null)return;
    const walker=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);
    let node,last=null,remaining=offset;
    while((node=walker.nextNode())){last=node;if(remaining<=node.textContent.length)break;remaining-=node.textContent.length;}
    if(!node){node=last;if(!node){node=document.createTextNode("");code.append(node);}remaining=node.textContent.length;}
    const range=document.createRange();range.setStart(node,Math.min(remaining,node.textContent.length));range.collapse(true);
    const selection=document.getSelection();selection.removeAllRanges();selection.addRange(range);
  }
  const gutter=$("gutter");
  function numberLines(){const n=code.textContent.replace(/\n$/,"").split("\n").length;gutter.textContent=Array.from({length:n},(_,i)=>i+1).join("\n");gutter.scrollTop=code.scrollTop;}
  code.addEventListener("scroll",()=>{gutter.scrollTop=code.scrollTop;});
  function paint(){setTimeout(numberLines);
    const source=readSource(),offset=caretOffset();
    const parts=source.split(/(#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b|==|!=|<=|>=|[{}()[\],;=+*/%<>!-])/g);
    code.innerHTML=parts.map(part=>{
      const kind=part.startsWith("#")?"com":part.startsWith('"')||part.startsWith("'")?"str":/^\d+(?:\.\d+)?$/.test(part)?"num":keywords[part]||(/^(==|!=|<=|>=|[{}()[\],;=+*/%<>!-])$/.test(part)?"op":"");
      return kind?'<span class="'+kind+'">'+escapeHTML(part)+'</span>':escapeHTML(part);
    }).join("");
    restoreCaret(offset);
  }
  function insertTextAtCaret(value){
    code.focus();
    const selection=document.getSelection();
    let range;
    if(selection&&selection.rangeCount&&code.contains(selection.anchorNode))range=selection.getRangeAt(0);
    else{range=document.createRange();range.selectNodeContents(code);range.collapse(false);}
    range.deleteContents();
    const textNode=document.createTextNode(value);range.insertNode(textNode);
    range.setStart(textNode,textNode.length);range.collapse(true);
    selection.removeAllRanges();selection.addRange(range);
    code.dispatchEvent(new Event("input",{bubbles:true}));
  }
  const hist=$("history"),ps=$("ps");
  output.addEventListener("click",()=>{if(!String(getSelection()))terminal.focus();});
  // the question box shown on the page (also copied into exported websites)
  function askBox(doc,parent,question,done){
    const make=(tag,css)=>{const el=doc.createElement(tag);el.style.cssText=css;return el;};
    const box=make("div","display:flex;flex-wrap:wrap;gap:8px;align-items:center;max-width:420px;margin:12px 0;padding:14px;border-radius:12px;background:#fff;color:#1f2937;box-shadow:0 6px 24px #0002;font:15px system-ui,sans-serif;text-align:left");
    const label=make("label","width:100%;font-weight:600"),input=make("input","flex:1;min-width:0;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font:inherit"),ok=make("button","padding:9px 16px;border:0;border-radius:8px;background:#2563eb;color:#fff;font:inherit;cursor:pointer");
    label.textContent=question;ok.textContent="OK";ok.type="button";
    ok.onclick=()=>done(input.value);input.onkeydown=e=>{if(e.key==="Enter")done(input.value);};
    box.append(label,input,ok);parent.append(box);input.focus();return box;
  }
  function log(message){hist.textContent+=String(message)+"\n";output.scrollTop=output.scrollHeight;}
  function clearPreview(){const doc=frame.contentDocument;if(!doc?.body)return;doc.body.replaceChildren();doc.body.style.cssText="font-family:Segoe UI,Arial,sans-serif;padding:24px;margin:0;min-height:100vh;box-sizing:border-box";stack=[doc.body];lastElement=null;}
  function draw({what,value,id,url,action,property}){
    const doc=frame.contentDocument;if(!doc)return;
    if(what==="page"){doc.title=value;clearPreview();return;}
    if(what==="window"||what==="title"){doc.title=value;return;}
    if(what==="container"){if(action==="start"){const box=doc.createElement("div");box.style.cssText="padding:16px;margin:12px 0;border:1px solid #ccd2dc;border-radius:10px";stack[stack.length-1].append(box);stack.push(box);}else if(stack.length>1)stack.pop();return;}
    if(what==="style"){if(lastElement){lastElement.style.setProperty(property,value);if(property==="text-align"&&/^(BUTTON|IMG|INPUT)$/.test(lastElement.tagName)){lastElement.style.display="block";lastElement.style.marginLeft=value==="left"?"0":"auto";lastElement.style.marginRight=value==="right"?"0":"auto";}}return;}
    if(what==="background"){doc.body.style.background=value;return;}
    let item;
    if(what==="heading")item=doc.createElement("h1");else if(what==="text")item=doc.createElement("p");else if(what==="button")item=doc.createElement("button");else if(what==="image"){item=doc.createElement("img");item.src=value;item.alt="Spark image";item.style.maxWidth="100%";}else if(what==="link"){item=doc.createElement("a");item.href=url;item.target="_blank";item.rel="noopener noreferrer";item.textContent=value;}else if(what==="input"){item=doc.createElement("input");item.placeholder=value;item.type="text";item.style.cssText="padding:10px;border:1px solid #aaa;border-radius:6px";}else return;
    if(!["image","link","input"].includes(what))item.textContent=value;
    if(what==="button")item.style.cssText="font-size:15px;padding:10px 18px;margin:6px 0;border:0;border-radius:7px;background:#2563eb;color:white;cursor:pointer";
    if(id!==undefined)item.dataset.sparkId=String(id);
    stack[stack.length-1].append(item);lastElement=item;
  }
  frame.addEventListener("load",()=>{clearPreview();frame.contentDocument.addEventListener("click",async event=>{const target=event.target.closest("[data-spark-id]");if(!target||(!engine&&!terminalEngine))return;try{await (engine||terminalEngine).runClick(Number(target.dataset.sparkId));}catch(error){log("Error: "+error.message);}});});
  frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><title>Spark Preview</title></head><body></body></html>';
  function ask(question){
    log(question);ps.textContent="";
    return new Promise(resolve=>{let box=null;waitingForInput=answer=>{waitingForInput=null;box?.remove();ps.textContent=">";resolve(answer!==""&&!Number.isNaN(Number(answer))?Number(answer):answer);};const doc=frame.contentDocument;if(doc?.body)box=askBox(doc,stack[stack.length-1]||doc.body,question,answer=>{log(answer);waitingForInput?.(answer);});else terminal.focus();});
  }
  function stop(){runVersion++;engine=null;$("run").classList.remove("running");if(waitingForInput){waitingForInput("");}}
  async function run(keep){
    stop();const thisRun=runVersion;if(!keep)hist.textContent="";clearPreview();
    try{
      const result=await SparkCore.execute(readSource(),{print:log,ask,draw,shouldStop:()=>thisRun!==runVersion});
      if(thisRun!==runVersion)return;
      engine=result;$("run").classList.add("running");log("[Spark program finished]");
    }catch(error){if(thisRun!==runVersion)return;log("Error: "+error.message);if(error.at!==undefined)log("Line "+(readSource().slice(0,error.at).split("\n").length));}
  }
  function updateName(){$("filename").textContent=currentName+(dirty?" •":"");}
  function newFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;code.textContent="";currentName="untitled.spk";dirty=false;updateName();paint();stop();clearPreview();hist.textContent="New Spark file.\n";}
  function openFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;$("openFile").click();}
  $("openFile").addEventListener("change",async event=>{const file=event.target.files[0];if(!file)return;code.textContent=await file.text();currentName=file.name;dirty=false;updateName();paint();stop();event.target.value="";});

  const EMBEDDED_SPARK_CORE="Ly8gQnJvd3Nlci1mcmllbmRseSBTcGFyayBpbnRlcnByZXRlci4gQXN5bmMgZXhlY3V0aW9uIGFsbG93cyB0ZXJtaW5hbC1iYXNlZCBhc2sgcHJvbXB0cy4KKGZ1bmN0aW9uIChnbG9iYWwpIHsKICBmdW5jdGlvbiBsZXgoc3JjKSB7CiAgICBjb25zdCByZSA9IC9ccyt8Iy4qfChcZCsoPzpcLlxkKyk/KXwiKFteIlxuXSopInwoW0EtWmEtel9dXHcqKXwoPT18IT18PD18Pj18Wy0rKlwvJTw+PSgpe30sOyFdKXwoLikvZzsKICAgIGNvbnN0IHRva2Vucz1bXTtsZXQgbSxsaW5lPTE7CiAgICB3aGlsZSgobT1yZS5leGVjKHNyYykpKXtjb25zdFtyYXcsbnVtLHN0cixuYW1lLHN5bSxiYWRdPW07CiAgICAgIGlmKG51bSl0b2tlbnMucHVzaCh7dHlwZToibnVtIix2YWx1ZTpOdW1iZXIobnVtKSxsaW5lLGF0Om0uaW5kZXh9KTsKICAgICAgZWxzZSBpZihzdHIhPT11bmRlZmluZWQpdG9rZW5zLnB1c2goe3R5cGU6InN0ciIsdmFsdWU6c3RyLGxpbmUsYXQ6bS5pbmRleH0pOwogICAgICBlbHNlIGlmKG5hbWUpdG9rZW5zLnB1c2goe3R5cGU6Im5hbWUiLHZhbHVlOm5hbWUsbGluZSxhdDptLmluZGV4fSk7CiAgICAgIGVsc2UgaWYoc3ltKXRva2Vucy5wdXNoKHt0eXBlOiJzeW0iLHZhbHVlOnN5bSxsaW5lLGF0Om0uaW5kZXh9KTsKICAgICAgZWxzZSBpZihiYWQpdGhyb3cgT2JqZWN0LmFzc2lnbihuZXcgRXJyb3IoYmFkPT09JyInP2BMaW5lICR7bGluZX06IG1pc3NpbmcgdGhlIGNsb3NpbmcgImA6YExpbmUgJHtsaW5lfTogIiR7YmFkfSIgaXNuJ3QgYWxsb3dlZCBoZXJlYCkse2F0Om0uaW5kZXh9KTsKICAgICAgbGluZSs9cmF3LnNwbGl0KCJcbiIpLmxlbmd0aC0xOwogICAgfQogICAgdG9rZW5zLnB1c2goe3R5cGU6ImVuZCIsdmFsdWU6ImVuZCBvZiBmaWxlIixsaW5lLGF0OnNyYy5sZW5ndGh9KTtyZXR1cm4gdG9rZW5zOwogIH0KICBmdW5jdGlvbiBwYXJzZSh0b2tlbnMpewogICAgbGV0IHBvcz0wO2NvbnN0IHBlZWs9KCk9PnRva2Vuc1twb3NdLG5leHQ9KCk9PnRva2Vuc1twb3MrK10saXM9dj0+cGVlaygpLnR5cGUhPT0ic3RyIiYmcGVlaygpLnZhbHVlPT09djsKICAgIGNvbnN0IGZhaWw9d2hhdD0+e2NvbnN0IGJlZm9yZT10b2tlbnNbcG9zLTFdLHQ9cGVlaygpLGJhZD0hYmVmb3JlfHx0LmxpbmU9PT1iZWZvcmUubGluZT90OmJlZm9yZTt0aHJvdyBPYmplY3QuYXNzaWduKG5ldyBFcnJvcihgTGluZSAke2JhZC5saW5lfTogZXhwZWN0ZWQgJHt3aGF0fSBoZXJlYCkse2F0OmJhZC5hdH0pO307CiAgICBjb25zdCBlYXQ9dj0+aXModik/bmV4dCgpOmZhaWwoImEgIit2KSxpZGVudD0oKT0+cGVlaygpLnR5cGU9PT0ibmFtZSI/bmV4dCgpLnZhbHVlOmZhaWwoImEgbmFtZSBvciB2YWx1ZSIpOwogICAgZnVuY3Rpb24gYmxvY2soKXtlYXQoInsiKTtjb25zdCBib2R5PVtdO3doaWxlKCFpcygifSIpKXtpZihwZWVrKCkudHlwZT09PSJlbmQiKWZhaWwoImEgfSIpO2JvZHkucHVzaChzdGF0ZW1lbnQoKSk7fWVhdCgifSIpO3JldHVybiBib2R5O30KICAgIGZ1bmN0aW9uIGxpc3QoaXRlbSl7ZWF0KCIoIik7Y29uc3Qgb3V0PVtdO3doaWxlKCFpcygiKSIpKXtvdXQucHVzaChpdGVtKCkpO2lmKCFpcygiKSIpKWVhdCgiLCIpO31lYXQoIikiKTtyZXR1cm4gb3V0O30KICAgIGZ1bmN0aW9uIHN0YXRlbWVudCgpe2NvbnN0IG49Y29tbWFuZCgpO2lmKCFbImlmIiwid2hpbGUiLCJyZXBlYXQiLCJmdW5jIiwiYnV0dG9uIiwiY29udGFpbmVyIiwib25DbGljayJdLmluY2x1ZGVzKG4udHlwZSkpe2lmKGlzKCI7IikpbmV4dCgpO2Vsc2UgaWYocGVlaygpLnR5cGUhPT0iZW5kIiYmIWlzKCJ9IikmJnBlZWsoKS5saW5lPT09dG9rZW5zW3Bvcy0xXS5saW5lKWZhaWwoImEgOyBvciBhIG5ldyBsaW5lIik7fXJldHVybiBuO30KICAgIGZ1bmN0aW9uIGNvbW1hbmQoKXsKICAgICAgaWYoaXMoImxldCIpfHxpcygidmFyIikpe25leHQoKTtjb25zdCBuYW1lPWlkZW50KCk7ZWF0KCI9Iik7cmV0dXJue3R5cGU6ImxldCIsbmFtZSx2YWx1ZTpleHByKCl9O30KICAgICAgaWYoaXMoInByaW50Iikpe25leHQoKTtyZXR1cm57dHlwZToicHJpbnQiLHZhbHVlOmV4cHIoKX07fQogICAgICBpZihpcygicmV0dXJuIikpe25leHQoKTtyZXR1cm57dHlwZToicmV0dXJuIix2YWx1ZTpleHByKCl9O30KICAgICAgaWYoWyJ3aW5kb3ciLCJoZWFkaW5nIiwidGV4dCIsImJhY2tncm91bmQiLCJ0aXRsZSIsImltYWdlIiwiaW5wdXQiXS5pbmNsdWRlcyhwZWVrKCkudmFsdWUpJiZwZWVrKCkudHlwZT09PSJuYW1lIilyZXR1cm57dHlwZToic2NyZWVuIix3aGF0Om5leHQoKS52YWx1ZSx2YWx1ZTpleHByKCl9OwogICAgICBpZihpcygibGluayIpKXtuZXh0KCk7cmV0dXJue3R5cGU6ImxpbmsiLGxhYmVsOmV4cHIoKSx1cmw6ZXhwcigpfTt9CiAgICAgIGlmKGlzKCJzdHlsZSIpKXtuZXh0KCk7cmV0dXJue3R5cGU6InN0eWxlIixwcm9wZXJ0eTpleHByKCksdmFsdWU6ZXhwcigpfTt9CiAgICAgIGNvbnN0IGxvb2s9e2NvbG9yOiJjb2xvciIsc2l6ZToiZm9udC1zaXplIixmb250OiJmb250LWZhbWlseSIsYWxpZ246InRleHQtYWxpZ24iLHJvdW5kOiJib3JkZXItcmFkaXVzIn07CiAgICAgIGlmKHBlZWsoKS50eXBlPT09Im5hbWUiJiZPYmplY3QuaGFzT3duKGxvb2sscGVlaygpLnZhbHVlKSYmIVsiPSIsIigiXS5pbmNsdWRlcyh0b2tlbnNbcG9zKzFdLnZhbHVlKSl7Y29uc3Qgd29yZD1uZXh0KCkudmFsdWU7bGV0IHZhbHVlPWV4cHIoKTtpZih3b3JkPT09InNpemUifHx3b3JkPT09InJvdW5kIil2YWx1ZT17dHlwZToib3AiLG9wOiIrIixsZWZ0OnZhbHVlLHJpZ2h0Ont0eXBlOiJ2YWx1ZSIsdmFsdWU6InB4In19O3JldHVybnt0eXBlOiJzdHlsZSIscHJvcGVydHk6e3R5cGU6InZhbHVlIix2YWx1ZTpsb29rW3dvcmRdfSx2YWx1ZX07fQogICAgICBpZihpcygicGFnZSIpKXtuZXh0KCk7cmV0dXJue3R5cGU6InBhZ2UiLG5hbWU6ZXhwcigpfTt9CiAgICAgIGlmKGlzKCJjb250YWluZXIiKSl7bmV4dCgpO3JldHVybnt0eXBlOiJjb250YWluZXIiLGJvZHk6YmxvY2soKX07fQogICAgICBpZihpcygib24iKSl7bmV4dCgpO2VhdCgiY2xpY2siKTtyZXR1cm57dHlwZToib25DbGljayIsYm9keTpibG9jaygpfTt9CiAgICAgIGlmKGlzKCJidXR0b24iKSl7bmV4dCgpO3JldHVybnt0eXBlOiJidXR0b24iLGxhYmVsOmV4cHIoKSxib2R5OmJsb2NrKCl9O30KICAgICAgaWYoaXMoInJlcGVhdCIpKXtuZXh0KCk7cmV0dXJue3R5cGU6InJlcGVhdCIsdGltZXM6ZXhwcigpLGJvZHk6YmxvY2soKX07fQogICAgICBpZihpcygid2hpbGUiKSl7bmV4dCgpO3JldHVybnt0eXBlOiJ3aGlsZSIsdGVzdDpleHByKCksYm9keTpibG9jaygpfTt9CiAgICAgIGlmKGlzKCJpZiIpKXtuZXh0KCk7Y29uc3Qgbj17dHlwZToiaWYiLHRlc3Q6ZXhwcigpLGJvZHk6YmxvY2soKSxvdGhlcjpbXX07aWYoaXMoImVsc2UiKSl7bmV4dCgpO24ub3RoZXI9aXMoImlmIik/W3N0YXRlbWVudCgpXTpibG9jaygpO31yZXR1cm4gbjt9CiAgICAgIGlmKGlzKCJmdW5jIikpe25leHQoKTtyZXR1cm57dHlwZToiZnVuYyIsbmFtZTppZGVudCgpLHBhcmFtczpsaXN0KGlkZW50KSxib2R5OmJsb2NrKCl9O30KICAgICAgY29uc3QgZT1leHByKCk7aWYoaXMoIj0iKSl7aWYoZS50eXBlIT09InZhciIpZmFpbCgiYSB2YXJpYWJsZSBuYW1lIGJlZm9yZSB0aGUgPSIpO25leHQoKTtyZXR1cm57dHlwZToiYXNzaWduIixuYW1lOmUubmFtZSx2YWx1ZTpleHByKCl9O31yZXR1cm4gZTsKICAgIH0KICAgIGZ1bmN0aW9uIG9wZXJhdG9yKGxldmVsKXtpZihsZXZlbD09PTImJihpcygiaXMiKXx8KGlzKCIhIikmJnRva2Vuc1twb3MrMV0udmFsdWU9PT0iaXMiKSkpe2NvbnN0IGZsaXBwZWQ9bmV4dCgpLnZhbHVlPT09IiEiO2lmKGZsaXBwZWQpbmV4dCgpO2Vsc2UgaWYoaXMoIm5vdCIpfHxpcygiISIpKXtuZXh0KCk7cmV0dXJuIiE9Ijt9cmV0dXJuIGZsaXBwZWQ/IiE9IjoiPT0iO31yZXR1cm4gcGVlaygpLnR5cGUhPT0ic3RyIiYmbGV2ZWxzW2xldmVsXS5pbmNsdWRlcyhwZWVrKCkudmFsdWUpP25leHQoKS52YWx1ZTpudWxsO30KICAgIGNvbnN0IGxldmVscz1bWyJvciJdLFsiYW5kIl0sWyI9PSIsIiE9Il0sWyI8IiwiPiIsIjw9IiwiPj0iXSxbIisiLCItIl0sWyIqIiwiLyIsIiUiXV07CiAgICBmdW5jdGlvbiBleHByKGxldmVsPTApe2lmKGxldmVsPT09MiYmKGlzKCJub3QiKXx8aXMoIiEiKSkpe25leHQoKTtyZXR1cm57dHlwZToibm90Iix2YWx1ZTpleHByKDIpfTt9aWYobGV2ZWw9PT1sZXZlbHMubGVuZ3RoKXJldHVybiB1bmFyeSgpO2xldCBsZWZ0PWV4cHIobGV2ZWwrMSksb3A7d2hpbGUoKG9wPW9wZXJhdG9yKGxldmVsKSkpbGVmdD17dHlwZToib3AiLG9wLGxlZnQscmlnaHQ6ZXhwcihsZXZlbCsxKX07cmV0dXJuIGxlZnQ7fQogICAgZnVuY3Rpb24gdW5hcnkoKXtpZihpcygiLSIpKXtuZXh0KCk7cmV0dXJue3R5cGU6Im9wIixvcDoiLSIsbGVmdDp7dHlwZToidmFsdWUiLHZhbHVlOjB9LHJpZ2h0OnVuYXJ5KCl9O31jb25zdCB0PXBlZWsoKTtpZihpcygiYXNrIikpe25leHQoKTtyZXR1cm57dHlwZToiYXNrIixwcm9tcHQ6ZXhwcigpfTt9aWYodC50eXBlPT09Im51bSJ8fHQudHlwZT09PSJzdHIiKXtuZXh0KCk7cmV0dXJue3R5cGU6InZhbHVlIix2YWx1ZTp0LnZhbHVlfTt9aWYoaXMoIigiKSl7bmV4dCgpO2NvbnN0IGU9ZXhwcigpO2VhdCgiKSIpO3JldHVybiBlO31jb25zdCBuYW1lPWlkZW50KCk7cmV0dXJuIGlzKCIoIik/e3R5cGU6ImNhbGwiLG5hbWUsYXJnczpsaXN0KGV4cHIpfTp7dHlwZToidmFyIixuYW1lfTt9CiAgICBjb25zdCBwcm9ncmFtPVtdO3doaWxlKHBlZWsoKS50eXBlIT09ImVuZCIpcHJvZ3JhbS5wdXNoKHN0YXRlbWVudCgpKTtyZXR1cm4gcHJvZ3JhbTsKICB9CiAgY29uc3Qgc2FtZT0oYSxiKT0+dHlwZW9mIGE9PT0ic3RyaW5nIiYmdHlwZW9mIGI9PT0ic3RyaW5nIj9hLnRvTG93ZXJDYXNlKCk9PT1iLnRvTG93ZXJDYXNlKCk6YT09PWI7CiAgY29uc3Qgb3BzPXsiKyI6KGEsYik9PmErYiwiLSI6KGEsYik9PmEtYiwiKiI6KGEsYik9PmEqYiwiLyI6KGEsYik9PmEvYiwiJSI6KGEsYik9PmElYiwiPCI6KGEsYik9PmE8YiwiPiI6KGEsYik9PmE+YiwiPD0iOihhLGIpPT5hPD1iLCI+PSI6KGEsYik9PmE+PWIsIj09IjpzYW1lLCIhPSI6KGEsYik9PiFzYW1lKGEsYiksYW5kOihhLGIpPT5Cb29sZWFuKGEmJmIpLG9yOihhLGIpPT5Cb29sZWFuKGF8fGIpfTsKICBjbGFzcyBSZXR1cm57Y29uc3RydWN0b3IodmFsdWUpe3RoaXMudmFsdWU9dmFsdWU7fX0KICBhc3luYyBmdW5jdGlvbiBleGVjdXRlKHNvdXJjZSxob3N0LHNlc3Npb24pewogICAgY29uc3QgYnV0dG9ucz1bXTtsZXQgbGFzdD0tMTtjb25zdCByb290PXNlc3Npb24/LnNjb3BlfHxPYmplY3QuY3JlYXRlKG51bGwpOwogICAgZnVuY3Rpb24gZmluZChzY29wZSxuYW1lKXtpZighKG5hbWUgaW4gc2NvcGUpKXRocm93IG5ldyBFcnJvcignIicrbmFtZSsnIiBpcyBub3QgZGVmaW5lZCcpO3doaWxlKCFPYmplY3QuaGFzT3duKHNjb3BlLG5hbWUpKXNjb3BlPU9iamVjdC5nZXRQcm90b3R5cGVPZihzY29wZSk7cmV0dXJuIHNjb3BlO30KICAgIGFzeW5jIGZ1bmN0aW9uIHJ1bihub2RlLHNjb3BlKXsKICAgICAgaWYoaG9zdC5zaG91bGRTdG9wPy4oKSl0aHJvdyBuZXcgRXJyb3IoIkV4ZWN1dGlvbiBzdG9wcGVkLiIpOwogICAgICBpZihBcnJheS5pc0FycmF5KG5vZGUpKXtmb3IoY29uc3QgbiBvZiBub2RlKWF3YWl0IHJ1bihuLHNjb3BlKTtyZXR1cm47fQogICAgICBzd2l0Y2gobm9kZS50eXBlKXsKICAgICAgICBjYXNlInZhbHVlIjpyZXR1cm4gbm9kZS52YWx1ZTsKICAgICAgICBjYXNlInZhciI6cmV0dXJuIGZpbmQoc2NvcGUsbm9kZS5uYW1lKVtub2RlLm5hbWVdOwogICAgICAgIGNhc2UibGV0IjpzY29wZVtub2RlLm5hbWVdPWF3YWl0IHJ1bihub2RlLnZhbHVlLHNjb3BlKTtyZXR1cm47CiAgICAgICAgY2FzZSJhc3NpZ24iOmZpbmQoc2NvcGUsbm9kZS5uYW1lKVtub2RlLm5hbWVdPWF3YWl0IHJ1bihub2RlLnZhbHVlLHNjb3BlKTtyZXR1cm47CiAgICAgICAgY2FzZSJwcmludCI6aG9zdC5wcmludChTdHJpbmcoYXdhaXQgcnVuKG5vZGUudmFsdWUsc2NvcGUpKSk7cmV0dXJuOwogICAgICAgIGNhc2Uic2NyZWVuIjp7Y29uc3QgaWQ9WyJoZWFkaW5nIiwidGV4dCIsImltYWdlIiwiaW5wdXQiXS5pbmNsdWRlcyhub2RlLndoYXQpP2J1dHRvbnMubGVuZ3RoOnVuZGVmaW5lZDtob3N0LmRyYXcoe3doYXQ6bm9kZS53aGF0LHZhbHVlOlN0cmluZyhhd2FpdCBydW4obm9kZS52YWx1ZSxzY29wZSkpLGlkfSk7aWYoaWQhPT11bmRlZmluZWQpe2xhc3Q9aWQ7YnV0dG9ucy5wdXNoKHtib2R5OltdLHNjb3BlfSk7fXJldHVybjt9CiAgICAgICAgY2FzZSJsaW5rIjp7Y29uc3QgaWQ9YnV0dG9ucy5sZW5ndGg7aG9zdC5kcmF3KHt3aGF0OiJsaW5rIix2YWx1ZTpTdHJpbmcoYXdhaXQgcnVuKG5vZGUubGFiZWwsc2NvcGUpKSx1cmw6U3RyaW5nKGF3YWl0IHJ1bihub2RlLnVybCxzY29wZSkpLGlkfSk7bGFzdD1pZDtidXR0b25zLnB1c2goe2JvZHk6W10sc2NvcGV9KTtyZXR1cm47fQogICAgICAgIGNhc2Uic3R5bGUiOmhvc3QuZHJhdyh7d2hhdDoic3R5bGUiLHByb3BlcnR5OlN0cmluZyhhd2FpdCBydW4obm9kZS5wcm9wZXJ0eSxzY29wZSkpLHZhbHVlOlN0cmluZyhhd2FpdCBydW4obm9kZS52YWx1ZSxzY29wZSkpfSk7cmV0dXJuOwogICAgICAgIGNhc2UicGFnZSI6aG9zdC5kcmF3KHt3aGF0OiJwYWdlIix2YWx1ZTpTdHJpbmcoYXdhaXQgcnVuKG5vZGUubmFtZSxzY29wZSkpfSk7cmV0dXJuOwogICAgICAgIGNhc2UiY29udGFpbmVyIjpob3N0LmRyYXcoe3doYXQ6ImNvbnRhaW5lciIsYWN0aW9uOiJzdGFydCJ9KTthd2FpdCBydW4obm9kZS5ib2R5LHNjb3BlKTtob3N0LmRyYXcoe3doYXQ6ImNvbnRhaW5lciIsYWN0aW9uOiJlbmQifSk7cmV0dXJuOwogICAgICAgIGNhc2Uib25DbGljayI6aWYobGFzdDwwKXRocm93IG5ldyBFcnJvcigib24gY2xpY2sgbXVzdCBjb21lIGFmdGVyIGFuIGVsZW1lbnQiKTtidXR0b25zW2xhc3RdPXtib2R5Om5vZGUuYm9keSxzY29wZX07cmV0dXJuOwogICAgICAgIGNhc2UiYnV0dG9uIjp7Y29uc3QgaWQ9YnV0dG9ucy5sZW5ndGg7aG9zdC5kcmF3KHt3aGF0OiJidXR0b24iLHZhbHVlOlN0cmluZyhhd2FpdCBydW4obm9kZS5sYWJlbCxzY29wZSkpLGlkfSk7bGFzdD1pZDtidXR0b25zLnB1c2goe2JvZHk6bm9kZS5ib2R5LHNjb3BlfSk7cmV0dXJuO30KICAgICAgICBjYXNlIm5vdCI6cmV0dXJuICFhd2FpdCBydW4obm9kZS52YWx1ZSxzY29wZSk7CiAgICAgICAgY2FzZSJvcCI6e2NvbnN0IGE9YXdhaXQgcnVuKG5vZGUubGVmdCxzY29wZSk7aWYobm9kZS5vcD09PSJhbmQiJiYhYSlyZXR1cm4gZmFsc2U7aWYobm9kZS5vcD09PSJvciImJmEpcmV0dXJuIHRydWU7cmV0dXJuIG9wc1tub2RlLm9wXShhLGF3YWl0IHJ1bihub2RlLnJpZ2h0LHNjb3BlKSk7fQogICAgICAgIGNhc2UiYXNrIjpyZXR1cm4gc2NvcGUuYW5zd2VyPWF3YWl0IGhvc3QuYXNrKFN0cmluZyhhd2FpdCBydW4obm9kZS5wcm9tcHQsc2NvcGUpKSk7CiAgICAgICAgY2FzZSJyZXBlYXQiOntjb25zdCBuPWF3YWl0IHJ1bihub2RlLnRpbWVzLHNjb3BlKTtmb3IobGV0IGk9MDtpPG47aSsrKWF3YWl0IHJ1bihub2RlLmJvZHksc2NvcGUpO3JldHVybjt9CiAgICAgICAgY2FzZSJpZiI6YXdhaXQgcnVuKGF3YWl0IHJ1bihub2RlLnRlc3Qsc2NvcGUpP25vZGUuYm9keTpub2RlLm90aGVyLHNjb3BlKTtyZXR1cm47CiAgICAgICAgY2FzZSJ3aGlsZSI6e2xldCBndWFyZD0wO3doaWxlKGF3YWl0IHJ1bihub2RlLnRlc3Qsc2NvcGUpKXtpZigrK2d1YXJkPjEwMDAwMCl0aHJvdyBuZXcgRXJyb3IoIkxvb3Agc3RvcHBlZDogdG9vIG1hbnkgcmVwZXRpdGlvbnMuIik7YXdhaXQgcnVuKG5vZGUuYm9keSxzY29wZSk7fXJldHVybjt9CiAgICAgICAgY2FzZSJmdW5jIjpzY29wZVtub2RlLm5hbWVdPXsuLi5ub2RlLHNjb3BlfTtyZXR1cm47CiAgICAgICAgY2FzZSJyZXR1cm4iOnRocm93IG5ldyBSZXR1cm4oYXdhaXQgcnVuKG5vZGUudmFsdWUsc2NvcGUpKTsKICAgICAgICBjYXNlImNhbGwiOntjb25zdCBmbj1maW5kKHNjb3BlLG5vZGUubmFtZSlbbm9kZS5uYW1lXTtpZihmbj8udHlwZSE9PSJmdW5jIil0aHJvdyBuZXcgRXJyb3IoJyInK25vZGUubmFtZSsnIiBpcyBub3QgYSBmdW5jdGlvbicpO2NvbnN0IGxvY2FsPU9iamVjdC5jcmVhdGUoZm4uc2NvcGUpO2ZvcihsZXQgaT0wO2k8Zm4ucGFyYW1zLmxlbmd0aDtpKyspbG9jYWxbZm4ucGFyYW1zW2ldXT1hd2FpdCBydW4obm9kZS5hcmdzW2ldPz97dHlwZToidmFsdWUiLHZhbHVlOjB9LHNjb3BlKTt0cnl7YXdhaXQgcnVuKGZuLmJvZHksbG9jYWwpO31jYXRjaChlKXtpZihlIGluc3RhbmNlb2YgUmV0dXJuKXJldHVybiBlLnZhbHVlO3Rocm93IGU7fXJldHVybiAwO30KICAgICAgfQogICAgfQogICAgY29uc3QgcHJvZ3JhbT1wYXJzZShsZXgoc291cmNlKSk7YXdhaXQgcnVuKHByb2dyYW0scm9vdCk7CiAgICByZXR1cm57cnVuQ2xpY2s6YXN5bmMgaWQ9Pntjb25zdCBiPWJ1dHRvbnNbaWRdO2lmKGIpYXdhaXQgcnVuKGIuYm9keSxiLnNjb3BlKTt9LGJ1dHRvbkNvdW50OmJ1dHRvbnMubGVuZ3RoLHNjb3BlOnJvb3R9OwogIH0KICBnbG9iYWwuU3BhcmtDb3JlPXtsZXgscGFyc2UsZXhlY3V0ZSxjcmVhdGVTZXNzaW9uOigpPT4oe3Njb3BlOk9iamVjdC5jcmVhdGUobnVsbCl9KX07Cn0pKHdpbmRvdyk7Cg==";
  function exportWebsite(){
    const source=readSource();
    const coreCode=decodeURIComponent(Array.from(atob(EMBEDDED_SPARK_CORE),c=>"%"+c.charCodeAt(0).toString(16).padStart(2,"0")).join(""));
    const runtime='(function(){const source=__SPARK_SOURCE__;const root=document.body;let stack=[root],last=null,engine=null;document.body.style.cssText="margin:0;padding:24px;min-height:100vh;box-sizing:border-box;font-family:system-ui,Arial,sans-serif";function draw({what,value,id,url,action,property}){if(what==="page"){document.title=value;root.replaceChildren();stack=[root];last=null;return;}if(what==="title"||what==="window"){document.title=value;return;}if(what==="background"){root.style.background=value;return;}if(what==="container"){if(action==="start"){const box=document.createElement("div");box.style.cssText="padding:16px;margin:12px 0;border:1px solid #ccd2dc;border-radius:10px";stack[stack.length-1].append(box);stack.push(box);}else if(stack.length>1)stack.pop();return;}if(what==="style"){if(last){last.style.setProperty(property,value);if(property==="text-align"&&/^(BUTTON|IMG|INPUT)$/.test(last.tagName)){last.style.display="block";last.style.marginLeft=value==="left"?"0":"auto";last.style.marginRight=value==="right"?"0":"auto";}}return;}let el;if(what==="heading")el=document.createElement("h1");else if(what==="text")el=document.createElement("p");else if(what==="button")el=document.createElement("button");else if(what==="image"){el=document.createElement("img");el.src=value;el.alt="";}else if(what==="link"){el=document.createElement("a");el.href=url;el.textContent=value;}else if(what==="input"){el=document.createElement("input");el.placeholder=value;el.type="text";}else return;if(!["image","link","input"].includes(what))el.textContent=value;if(what==="button"){el.type="button";el.style.cssText="padding:10px 18px;margin:6px 0;border:0;border-radius:7px;background:#2563eb;color:white;cursor:pointer";}if(id!==undefined)el.dataset.sparkId=String(id);stack[stack.length-1].append(el);last=el;}const host={print:value=>console.log(value),ask:question=>new Promise(resolve=>{const box=askBox(document,stack[stack.length-1],question,answer=>{box.remove();resolve(answer!==""&&!Number.isNaN(Number(answer))?Number(answer):answer);});}),draw,shouldStop:()=>false};SparkCore.execute(source,host).then(result=>{engine=result;document.addEventListener("click",event=>{const el=event.target.closest("[data-spark-id]");if(el&&engine)engine.runClick(Number(el.dataset.sparkId)).catch(error=>console.error(error));});}).catch(error=>{const pre=document.createElement("pre");pre.textContent="Spark error: "+error.message;root.append(pre);console.error(error);});})();';
    const boot=askBox.toString()+";"+runtime.replace("__SPARK_SOURCE__",()=>JSON.stringify(source));
    const safeCore=coreCode.split("</script").join("<\\/script");
    const safeBoot=boot.split("</script").join("<\\/script");
    const bundle='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spark Website</title><style>body{color:#222}img{max-width:100%;height:auto}input{padding:10px;border:1px solid #aaa;border-radius:6px}a{color:#2563eb}</style></head><body><script>'+safeCore+'</script><script>'+safeBoot+'</script></body></html>';
    const blob=new Blob([bundle],{type:"text/html;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=(currentName.endsWith(".spk")?currentName.slice(0,-4):currentName)+".html";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
    log("[Exported standalone website: "+a.download+"]");
  }
  function saveFile(){const blob=new Blob([readSource()],{type:"text/plain;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=currentName.endsWith(".spk")?currentName:currentName+".spk";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);dirty=false;updateName();log("[Downloaded "+a.download+"]");}
  async function terminalCommand(value){
    const command=value.trim();
    if(!command)return;
    const [first,second="",...rest]=command.toLowerCase().split(/\s+/),spk=first==="spk";
    if(/^\/?(help|clear|cls|run|stop)$/.test(first)||spk){
      const action=spk?second:first.replace("/","");
      if(action==="clear"||action==="cls"){hist.textContent="";return;}
      log("> "+command);
      if(action==="help")log("Spark Terminal commands:\n  spk start [file.spk]  Run your program\n  spk finish            Stop the running program\n  spk stop              Same as spk finish\n  clear                 Clear the terminal");
      else if(action==="start"||action==="run"){
        const name=rest.join(" ");
        if(name&&name!==currentName.toLowerCase())log("Could not find "+name+". Use Open to load it first.");
        else await run(true);
      }else if(action==="stop"||action==="finish"){stop();log("[Spark program stopped]");}
      else log("Usage: spk start [file.spk]  |  spk finish  |  spk stop");
      return;
    }
    log("> "+command);
    try{
      const result=await SparkCore.execute(command,{print:log,ask,draw,shouldStop:()=>false},terminalSession);
      terminalEngine=result;
    }catch(error){log("Error: "+error.message);}
  }
  terminal.addEventListener("keydown",event=>{
    if(event.ctrlKey&&event.key.toLowerCase()==="c"&&terminal.selectionStart===terminal.selectionEnd){event.preventDefault();stop();terminal.value="";log("^C");return;}
    if(event.key!=="Enter")return;event.preventDefault();const value=terminal.value;terminal.value="";
    if(waitingForInput&&/^spk\s+(stop|finish)\s*$/i.test(value.trim())){stop();log("[Spark program stopped]");}
    else if(waitingForInput){log(value);const resolve=waitingForInput;waitingForInput=null;ps.textContent=">";ps.textContent=">";resolve(value!==""&&!Number.isNaN(Number(value))?Number(value):value);}
    else terminalCommand(value);
  });
  $("export").onclick=exportWebsite;$("new").onclick=newFile;$("open").onclick=openFile;$("save").onclick=saveFile;$("run").onclick=()=>run();$("stop").onclick=()=>{stop();log("[Stopped]");};
  
  const docs = [
    ['print', 'Shows words or a value in the terminal.', 'print "hello"\nprint 2 + 3'],
    ['ask', 'Asks a question and waits for an answer. Store the answer in a variable.', 'var name = ask "your name?"\nprint name'],
    ['let / var', 'Creates a variable to save information. You can update it later.', 'let score = 0\nscore = score + 1\nprint score'],
    ['if / else', 'Runs different code depending on whether a condition is true.', 'if score is 1 {\n  print "one"\n} else if score is 2 {\n  print "two"\n} else {\n  print "other"\n}'],
    ['is / !is', 'Compares values. Spark also supports ==, !=, <, >, <=, and >=.', 'if name !is "sam" {\n  print "hi stranger"\n}'],
    ['and / or / not', 'Combines or reverses conditions. ! also means not.', 'if score > 1 and not (score > 5) {\n  print "ok"\n}'],
    ['repeat', 'Repeats a block a set number of times.', 'repeat 3 {\n  print "again"\n}'],
    ['while', 'Repeats a block while its condition stays true.', 'var n = 3\nwhile n > 0 {\n  print n\n  n = n - 1\n}'],
    ['func / return', 'Creates your own reusable command (function). return sends a value back.', 'func double(x) {\n  return x * 2\n}\nprint double(4)'],
    ['math', 'Use +, -, *, /, and % for addition, subtraction, multiplication, division, and remainder.', 'print (2 + 3) * 4 / 2 % 3'],
    ['# comment', 'A note for humans. Spark ignores comment lines.', '# this is my game'],
    ['window', 'Sets the title of the app-style preview window.', 'window "My App"'],
    ['page', 'Starts a webpage in the live preview. Put page content commands after it.', 'page "My Website";\ntitle "Welcome!";\nheading "Hello world!";\ntext "My first Spark webpage.";'],
    ['title', 'Sets the webpage or preview title.', 'title "My Website"'],
    ['image', 'Displays an image using its URL.', 'image "https://example.com/photo.png"'],
    ['link', 'Creates a clickable link.', 'link "Visit Google" "https://google.com"'],
    ['input', 'Adds a text input field to the webpage.', 'input "Enter your name"'],
    ['container', 'Groups webpage elements inside a bordered box.', 'container {\n  heading "Inside a box"\n  text "Grouped content"\n}'],
    ['style', 'Changes the last created element using a CSS property and value.', 'button "Blue button"\nstyle "background" "blue"'],
    ['on click', 'Runs Spark code when the last created element is clicked.', 'button "Click me"\non click {\n  print "You clicked it!"\n}'],
    ['background', 'Changes the preview or webpage background color.', 'background "black"'],
    ['color', 'Changes the text color of the last element.', 'heading "Hi"\ncolor "purple"'],
    ['size', 'Sets the text size of the last element.', 'text "Big"\nsize 30'],
    ['font', 'Changes the font of the last element.', 'text "Fancy"\nfont "Georgia"'],
    ['align', 'Moves the last element: left, center or right.', 'button "Go" { print "go" }\nalign "center"'],
    ['round', 'Rounds the corners of the last element.', 'button "Soft" { print "hi" }\nround 20'],
    ['heading', 'Adds a large heading to the webpage.', 'heading "Welcome"'],
    ['text', 'Adds a normal paragraph of text.', 'text "press the button"'],
    ['button', 'Creates a button that runs its block when clicked.', 'button "click me" {\n  print "clicked"\n}']
  ];
  const docKinds = {'print':'output','ask':'output','let / var':'vars','if / else':'flow','is / !is':'flow','and / or / not':'flow','repeat':'flow','while':'flow','func / return':'func','window':'elements','page':'elements','title':'elements','heading':'elements','text':'elements','image':'elements','link':'elements','input':'elements','container':'elements','button':'elements','on click':'behavior','background':'styling','style':'styling','color':'styling','size':'styling','font':'styling','align':'styling','round':'styling'};
  function showDocs(){
    const wanted=$("search").value.trim().toLowerCase();
    const found=docs.filter(d=>d.join(" ").toLowerCase().includes(wanted));
    $("list").innerHTML=found.map(([name,about,example])=>'<article class="doc-result"><h3 class="'+(docKinds[name]||"")+'">Command: '+escapeHTML(name)+'</h3><p><strong>What it does:</strong> '+escapeHTML(about)+'</p><p><strong>Example:</strong></p><pre>'+escapeHTML(example)+'</pre></article>').join("")||'<p class="empty">No matches. Try a command name like <b>print</b>, <b>repeat</b>, or <b>button</b>.</p>';
  }
  function openHelp(){ $("help").hidden=false;$("search").value="";showDocs();$("search").focus(); }

  $("helpBtn").onclick=openHelp;$("docsShortcut").onclick=openHelp;$("closeHelp").onclick=()=>$("help").hidden=true;$("search").addEventListener("input",showDocs);$("help").addEventListener("click",e=>{if(e.target===$("help"))$("help").hidden=true;});
  code.addEventListener("input",()=>{dirty=true;updateName();paint();});
  code.addEventListener("keydown",event=>{
    if(event.key==="Tab"||event.key==="Enter"){event.preventDefault();insertTextAtCaret(event.key==="Tab"?"  ":"\n");}
  });
  code.addEventListener("paste",event=>{
    event.preventDefault();insertTextAtCaret(event.clipboardData.getData("text/plain"));
  });
  document.addEventListener("keydown",event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="s"){event.preventDefault();saveFile();}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="o"){event.preventDefault();openFile();}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="f"){event.preventDefault();openHelp();}if(event.key==="F5"){event.preventDefault();run();}if(event.key==="Escape")$("help").hidden=true;});
  paint();updateName();ps.textContent=">";clearPreview();
})();

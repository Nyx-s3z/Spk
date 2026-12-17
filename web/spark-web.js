// Spark Web's browser-side IDE.
(() => {
  const $=id=>document.getElementById(id);
  const code=$("code"),output=$("output"),frame=$("site"),terminal=$("command");
  let currentName="untitled.spk",dirty=false,engine=null,terminalEngine=null,lastElement=null,stack=[],waitingForInput=null,runVersion=0;
  const terminalSession=SparkCore.createSession();
  const keywords={let:"vars",var:"vars",print:"output",ask:"output",if:"flow",else:"flow",while:"flow",repeat:"flow",is:"flow",not:"flow",and:"flow",or:"flow",func:"func",return:"func",window:"elements",page:"elements",title:"elements",heading:"elements",text:"elements",image:"elements",link:"elements",input:"elements",container:"elements",button:"elements",on:"behavior",click:"behavior",background:"styling",style:"styling"};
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
  function paint(){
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
  frame.addEventListener("load",()=>{clearPreview();frame.contentDocument.addEventListener("click",async event=>{const target=event.target.closest("[data-spark-id]");if(!target||(!engine&&!terminalEngine))return;try{await (engine||terminalEngine).runClick(Number(target.dataset.sparkId));}catch(error){log("Error: "+error.message);}});});
  frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><title>Spark Preview</title></head><body></body></html>';
  function ask(question){
    log(question);terminal.placeholder="Type your answer and press Enter…";terminal.focus();
    return new Promise(resolve=>{waitingForInput=answer=>{waitingForInput=null;terminal.placeholder="Enter a Spark CLI command… (try /help)";resolve(answer!==""&&!Number.isNaN(Number(answer))?Number(answer):answer);};});
  }
  function stop(){runVersion++;engine=null;$("run").classList.remove("running");if(waitingForInput){waitingForInput("");}}
  async function run(){
    stop();const thisRun=runVersion;output.textContent="";clearPreview();log("$ spark run");
    try{
      const result=await SparkCore.execute(readSource(),{print:log,ask,draw,shouldStop:()=>thisRun!==runVersion});
      if(thisRun!==runVersion)return;
      engine=result;$("run").classList.add("running");log("[Spark program finished]");
    }catch(error){if(thisRun!==runVersion)return;log("Error: "+error.message);if(error.at!==undefined)log("Line "+(readSource().slice(0,error.at).split("\n").length));}
  }
  function updateName(){$("filename").textContent=currentName+(dirty?" •":"");}
  function newFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;code.textContent="";currentName="untitled.spk";dirty=false;updateName();paint();stop();clearPreview();output.textContent="New Spark file.\n";}
  function openFile(){if(dirty&&!confirm("Discard unsaved changes?"))return;$("openFile").click();}
  $("openFile").addEventListener("change",async event=>{const file=event.target.files[0];if(!file)return;code.textContent=await file.text();currentName=file.name;dirty=false;updateName();paint();stop();event.target.value="";});

  const EMBEDDED_SPARK_CORE="Ly8gQnJvd3Nlci1mcmllbmRseSBTcGFyayBpbnRlcnByZXRlci4gQXN5bmMgZXhlY3V0aW9uIGFsbG93cyB0ZXJtaW5hbC1iYXNlZCBhc2sgcHJvbXB0cy4KKGZ1bmN0aW9uIChnbG9iYWwpIHsKICBmdW5jdGlvbiBsZXgoc3JjKSB7CiAgICBjb25zdCByZSA9IC9ccyt8Iy4qfChcZCsoPzpcLlxkKyk/KXwiKFteIlxuXSopInwoW0EtWmEtel9dXHcqKXwoPT18IT18PD18Pj18Wy0rKlwvJTw+PSgpe30sOyFdKXwoLikvZzsKICAgIGNvbnN0IHRva2Vucz1bXTtsZXQgbSxsaW5lPTE7CiAgICB3aGlsZSgobT1yZS5leGVjKHNyYykpKXtjb25zdFtyYXcsbnVtLHN0cixuYW1lLHN5bSxiYWRdPW07CiAgICAgIGlmKG51bSl0b2tlbnMucHVzaCh7dHlwZToibnVtIix2YWx1ZTpOdW1iZXIobnVtKSxsaW5lLGF0Om0uaW5kZXh9KTsKICAgICAgZWxzZSBpZihzdHIhPT11bmRlZmluZWQpdG9rZW5zLnB1c2goe3R5cGU6InN0ciIsdmFsdWU6c3RyLGxpbmUsYXQ6bS5pbmRleH0pOwogICAgICBlbHNlIGlmKG5hbWUpdG9rZW5zLnB1c2goe3R5cGU6Im5hbWUiLHZhbHVlOm5hbWUsbGluZSxhdDptLmluZGV4fSk7CiAgICAgIGVsc2UgaWYoc3ltKXRva2Vucy5wdXNoKHt0eXBlOiJzeW0iLHZhbHVlOnN5bSxsaW5lLGF0Om0uaW5kZXh9KTsKICAgICAgZWxzZSBpZihiYWQpdGhyb3cgT2JqZWN0LmFzc2lnbihuZXcgRXJyb3IoYmFkPT09JyInP2BMaW5lICR7bGluZX06IG1pc3NpbmcgdGhlIGNsb3NpbmcgImA6YExpbmUgJHtsaW5lfTogIiR7YmFkfSIgaXNuJ3QgYWxsb3dlZCBoZXJlYCkse2F0Om0uaW5kZXh9KTsKICAgICAgbGluZSs9cmF3LnNwbGl0KCJcbiIpLmxlbmd0aC0xOwogICAgfQogICAgdG9rZW5zLnB1c2goe3R5cGU6ImVuZCIsdmFsdWU6ImVuZCBvZiBmaWxlIixsaW5lLGF0OnNyYy5sZW5ndGh9KTtyZXR1cm4gdG9rZW5zOwogIH0KICBmdW5jdGlvbiBwYXJzZSh0b2tlbnMpewogICAgbGV0IHBvcz0wO2NvbnN0IHBlZWs9KCk9PnRva2Vuc1twb3NdLG5leHQ9KCk9PnRva2Vuc1twb3MrK10saXM9dj0+cGVlaygpLnR5cGUhPT0ic3RyIiYmcGVlaygpLnZhbHVlPT09djsKICAgIGNvbnN0IGZhaWw9d2hhdD0+e2NvbnN0IGJlZm9yZT10b2tlbnNbcG9zLTFdLHQ9cGVlaygpLGJhZD0hYmVmb3JlfHx0LmxpbmU9PT1iZWZvcmUubGluZT90OmJlZm9yZTt0aHJvdyBPYmplY3QuYXNzaWduKG5ldyBFcnJvcihgTGluZSAke2JhZC5saW5lfTogZXhwZWN0ZWQgJHt3aGF0fSBoZXJlYCkse2F0OmJhZC5hdH0pO307CiAgICBjb25zdCBlYXQ9dj0+aXModik/bmV4dCgpOmZhaWwoImEgIit2KSxpZGVudD0oKT0+cGVlaygpLnR5cGU9PT0ibmFtZSI/bmV4dCgpLnZhbHVlOmZhaWwoImEgbmFtZSBvciB2YWx1ZSIpOwogICAgZnVuY3Rpb24gYmxvY2soKXtlYXQoInsiKTtjb25zdCBib2R5PVtdO3doaWxlKCFpcygifSIpKXtpZihwZWVrKCkudHlwZT09PSJlbmQiKWZhaWwoImEgfSIpO2JvZHkucHVzaChzdGF0ZW1lbnQoKSk7fWVhdCgifSIpO3JldHVybiBib2R5O30KICAgIGZ1bmN0aW9uIGxpc3QoaXRlbSl7ZWF0KCIoIik7Y29uc3Qgb3V0PVtdO3doaWxlKCFpcygiKSIpKXtvdXQucHVzaChpdGVtKCkpO2lmKCFpcygiKSIpKWVhdCgiLCIpO31lYXQoIikiKTtyZXR1cm4gb3V0O30KICAgIGZ1bmN0aW9uIHN0YXRlbWVudCgpe2NvbnN0IG49Y29tbWFuZCgpO2lmKCFbImlmIiwid2hpbGUiLCJyZXBlYXQiLCJmdW5jIiwiYnV0dG9uIiwiY29udGFpbmVyIiwib25DbGljayJdLmluY2x1ZGVzKG4udHlwZSkpe2lmKGlzKCI7IikpbmV4dCgpO2Vsc2UgaWYocGVlaygpLnR5cGUhPT0iZW5kIiYmIWlzKCJ9IikmJnBlZWsoKS5saW5lPT09dG9rZW5zW3Bvcy0xXS5saW5lKWZhaWwoImEgOyBvciBhIG5ldyBsaW5lIik7fXJldHVybiBuO30KICAgIGZ1bmN0aW9uIGNvbW1hbmQoKXsKICAgICAgaWYoaXMoImxldCIpfHxpcygidmFyIikpe25leHQoKTtjb25zdCBuYW1lPWlkZW50KCk7ZWF0KCI9Iik7cmV0dXJue3R5cGU6ImxldCIsbmFtZSx2YWx1ZTpleHByKCl9O30KICAgICAgaWYoaXMoInByaW50Iikpe25leHQoKTtyZXR1cm57dHlwZToicHJpbnQiLHZhbHVlOmV4cHIoKX07fQogICAgICBpZihpcygicmV0dXJuIikpe25leHQoKTtyZXR1cm57dHlwZToicmV0dXJuIix2YWx1ZTpleHByKCl9O30KICAgICAgaWYoWyJ3aW5kb3ciLCJoZWFkaW5nIiwidGV4dCIsImJhY2tncm91bmQiLCJ0aXRsZSIsImltYWdlIiwiaW5wdXQiXS5pbmNsdWRlcyhwZWVrKCkudmFsdWUpJiZwZWVrKCkudHlwZT09PSJuYW1lIilyZXR1cm57dHlwZToic2NyZWVuIix3aGF0Om5leHQoKS52YWx1ZSx2YWx1ZTpleHByKCl9OwogICAgICBpZihpcygibGluayIpKXtuZXh0KCk7cmV0dXJue3R5cGU6ImxpbmsiLGxhYmVsOmV4cHIoKSx1cmw6ZXhwcigpfTt9CiAgICAgIGlmKGlzKCJzdHlsZSIpKXtuZXh0KCk7cmV0dXJue3R5cGU6InN0eWxlIixwcm9wZXJ0eTpleHByKCksdmFsdWU6ZXhwcigpfTt9CiAgICAgIGlmKGlzKCJwYWdlIikpe25leHQoKTtyZXR1cm57dHlwZToicGFnZSIsbmFtZTpleHByKCl9O30KICAgICAgaWYoaXMoImNvbnRhaW5lciIpKXtuZXh0KCk7cmV0dXJue3R5cGU6ImNvbnRhaW5lciIsYm9keTpibG9jaygpfTt9CiAgICAgIGlmKGlzKCJvbiIpKXtuZXh0KCk7ZWF0KCJjbGljayIpO3JldHVybnt0eXBlOiJvbkNsaWNrIixib2R5OmJsb2NrKCl9O30KICAgICAgaWYoaXMoImJ1dHRvbiIpKXtuZXh0KCk7cmV0dXJue3R5cGU6ImJ1dHRvbiIsbGFiZWw6ZXhwcigpLGJvZHk6YmxvY2soKX07fQogICAgICBpZihpcygicmVwZWF0Iikpe25leHQoKTtyZXR1cm57dHlwZToicmVwZWF0Iix0aW1lczpleHByKCksYm9keTpibG9jaygpfTt9CiAgICAgIGlmKGlzKCJ3aGlsZSIpKXtuZXh0KCk7cmV0dXJue3R5cGU6IndoaWxlIix0ZXN0OmV4cHIoKSxib2R5OmJsb2NrKCl9O30KICAgICAgaWYoaXMoImlmIikpe25leHQoKTtjb25zdCBuPXt0eXBlOiJpZiIsdGVzdDpleHByKCksYm9keTpibG9jaygpLG90aGVyOltdfTtpZihpcygiZWxzZSIpKXtuZXh0KCk7bi5vdGhlcj1pcygiaWYiKT9bc3RhdGVtZW50KCldOmJsb2NrKCk7fXJldHVybiBuO30KICAgICAgaWYoaXMoImZ1bmMiKSl7bmV4dCgpO3JldHVybnt0eXBlOiJmdW5jIixuYW1lOmlkZW50KCkscGFyYW1zOmxpc3QoaWRlbnQpLGJvZHk6YmxvY2soKX07fQogICAgICBjb25zdCBlPWV4cHIoKTtpZihpcygiPSIpKXtpZihlLnR5cGUhPT0idmFyIilmYWlsKCJhIHZhcmlhYmxlIG5hbWUgYmVmb3JlIHRoZSA9Iik7bmV4dCgpO3JldHVybnt0eXBlOiJhc3NpZ24iLG5hbWU6ZS5uYW1lLHZhbHVlOmV4cHIoKX07fXJldHVybiBlOwogICAgfQogICAgZnVuY3Rpb24gb3BlcmF0b3IobGV2ZWwpe2lmKGxldmVsPT09MiYmKGlzKCJpcyIpfHwoaXMoIiEiKSYmdG9rZW5zW3BvcysxXS52YWx1ZT09PSJpcyIpKSl7Y29uc3QgZmxpcHBlZD1uZXh0KCkudmFsdWU9PT0iISI7aWYoZmxpcHBlZCluZXh0KCk7ZWxzZSBpZihpcygibm90Iil8fGlzKCIhIikpe25leHQoKTtyZXR1cm4iIT0iO31yZXR1cm4gZmxpcHBlZD8iIT0iOiI9PSI7fXJldHVybiBwZWVrKCkudHlwZSE9PSJzdHIiJiZsZXZlbHNbbGV2ZWxdLmluY2x1ZGVzKHBlZWsoKS52YWx1ZSk/bmV4dCgpLnZhbHVlOm51bGw7fQogICAgY29uc3QgbGV2ZWxzPVtbIm9yIl0sWyJhbmQiXSxbIj09IiwiIT0iXSxbIjwiLCI+IiwiPD0iLCI+PSJdLFsiKyIsIi0iXSxbIioiLCIvIiwiJSJdXTsKICAgIGZ1bmN0aW9uIGV4cHIobGV2ZWw9MCl7aWYobGV2ZWw9PT0yJiYoaXMoIm5vdCIpfHxpcygiISIpKSl7bmV4dCgpO3JldHVybnt0eXBlOiJub3QiLHZhbHVlOmV4cHIoMil9O31pZihsZXZlbD09PWxldmVscy5sZW5ndGgpcmV0dXJuIHVuYXJ5KCk7bGV0IGxlZnQ9ZXhwcihsZXZlbCsxKSxvcDt3aGlsZSgob3A9b3BlcmF0b3IobGV2ZWwpKSlsZWZ0PXt0eXBlOiJvcCIsb3AsbGVmdCxyaWdodDpleHByKGxldmVsKzEpfTtyZXR1cm4gbGVmdDt9CiAgICBmdW5jdGlvbiB1bmFyeSgpe2lmKGlzKCItIikpe25leHQoKTtyZXR1cm57dHlwZToib3AiLG9wOiItIixsZWZ0Ont0eXBlOiJ2YWx1ZSIsdmFsdWU6MH0scmlnaHQ6dW5hcnkoKX07fWNvbnN0IHQ9cGVlaygpO2lmKGlzKCJhc2siKSl7bmV4dCgpO3JldHVybnt0eXBlOiJhc2siLHByb21wdDpleHByKCl9O31pZih0LnR5cGU9PT0ibnVtInx8dC50eXBlPT09InN0ciIpe25leHQoKTtyZXR1cm57dHlwZToidmFsdWUiLHZhbHVlOnQudmFsdWV9O31pZihpcygiKCIpKXtuZXh0KCk7Y29uc3QgZT1leHByKCk7ZWF0KCIpIik7cmV0dXJuIGU7fWNvbnN0IG5hbWU9aWRlbnQoKTtyZXR1cm4gaXMoIigiKT97dHlwZToiY2FsbCIsbmFtZSxhcmdzOmxpc3QoZXhwcil9Ont0eXBlOiJ2YXIiLG5hbWV9O30KICAgIGNvbnN0IHByb2dyYW09W107d2hpbGUocGVlaygpLnR5cGUhPT0iZW5kIilwcm9ncmFtLnB1c2goc3RhdGVtZW50KCkpO3JldHVybiBwcm9ncmFtOwogIH0KICBjb25zdCBzYW1lPShhLGIpPT50eXBlb2YgYT09PSJzdHJpbmciJiZ0eXBlb2YgYj09PSJzdHJpbmciP2EudG9Mb3dlckNhc2UoKT09PWIudG9Mb3dlckNhc2UoKTphPT09YjsKICBjb25zdCBvcHM9eyIrIjooYSxiKT0+YStiLCItIjooYSxiKT0+YS1iLCIqIjooYSxiKT0+YSpiLCIvIjooYSxiKT0+YS9iLCIlIjooYSxiKT0+YSViLCI8IjooYSxiKT0+YTxiLCI+IjooYSxiKT0+YT5iLCI8PSI6KGEsYik9PmE8PWIsIj49IjooYSxiKT0+YT49YiwiPT0iOnNhbWUsIiE9IjooYSxiKT0+IXNhbWUoYSxiKSxhbmQ6KGEsYik9PkJvb2xlYW4oYSYmYiksb3I6KGEsYik9PkJvb2xlYW4oYXx8Yil9OwogIGNsYXNzIFJldHVybntjb25zdHJ1Y3Rvcih2YWx1ZSl7dGhpcy52YWx1ZT12YWx1ZTt9fQogIGFzeW5jIGZ1bmN0aW9uIGV4ZWN1dGUoc291cmNlLGhvc3Qsc2Vzc2lvbil7CiAgICBjb25zdCBidXR0b25zPVtdO2xldCBsYXN0PS0xO2NvbnN0IHJvb3Q9c2Vzc2lvbj8uc2NvcGV8fE9iamVjdC5jcmVhdGUobnVsbCk7CiAgICBmdW5jdGlvbiBmaW5kKHNjb3BlLG5hbWUpe2lmKCEobmFtZSBpbiBzY29wZSkpdGhyb3cgbmV3IEVycm9yKCciJytuYW1lKyciIGlzIG5vdCBkZWZpbmVkJyk7d2hpbGUoIU9iamVjdC5oYXNPd24oc2NvcGUsbmFtZSkpc2NvcGU9T2JqZWN0LmdldFByb3RvdHlwZU9mKHNjb3BlKTtyZXR1cm4gc2NvcGU7fQogICAgYXN5bmMgZnVuY3Rpb24gcnVuKG5vZGUsc2NvcGUpewogICAgICBpZihob3N0LnNob3VsZFN0b3A/LigpKXRocm93IG5ldyBFcnJvcigiRXhlY3V0aW9uIHN0b3BwZWQuIik7CiAgICAgIGlmKEFycmF5LmlzQXJyYXkobm9kZSkpe2Zvcihjb25zdCBuIG9mIG5vZGUpYXdhaXQgcnVuKG4sc2NvcGUpO3JldHVybjt9CiAgICAgIHN3aXRjaChub2RlLnR5cGUpewogICAgICAgIGNhc2UidmFsdWUiOnJldHVybiBub2RlLnZhbHVlOwogICAgICAgIGNhc2UidmFyIjpyZXR1cm4gZmluZChzY29wZSxub2RlLm5hbWUpW25vZGUubmFtZV07CiAgICAgICAgY2FzZSJsZXQiOnNjb3BlW25vZGUubmFtZV09YXdhaXQgcnVuKG5vZGUudmFsdWUsc2NvcGUpO3JldHVybjsKICAgICAgICBjYXNlImFzc2lnbiI6ZmluZChzY29wZSxub2RlLm5hbWUpW25vZGUubmFtZV09YXdhaXQgcnVuKG5vZGUudmFsdWUsc2NvcGUpO3JldHVybjsKICAgICAgICBjYXNlInByaW50Ijpob3N0LnByaW50KFN0cmluZyhhd2FpdCBydW4obm9kZS52YWx1ZSxzY29wZSkpKTtyZXR1cm47CiAgICAgICAgY2FzZSJzY3JlZW4iOntjb25zdCBpZD1bImhlYWRpbmciLCJ0ZXh0IiwiaW1hZ2UiLCJpbnB1dCJdLmluY2x1ZGVzKG5vZGUud2hhdCk/YnV0dG9ucy5sZW5ndGg6dW5kZWZpbmVkO2hvc3QuZHJhdyh7d2hhdDpub2RlLndoYXQsdmFsdWU6U3RyaW5nKGF3YWl0IHJ1bihub2RlLnZhbHVlLHNjb3BlKSksaWR9KTtpZihpZCE9PXVuZGVmaW5lZCl7bGFzdD1pZDtidXR0b25zLnB1c2goe2JvZHk6W10sc2NvcGV9KTt9cmV0dXJuO30KICAgICAgICBjYXNlImxpbmsiOntjb25zdCBpZD1idXR0b25zLmxlbmd0aDtob3N0LmRyYXcoe3doYXQ6ImxpbmsiLHZhbHVlOlN0cmluZyhhd2FpdCBydW4obm9kZS5sYWJlbCxzY29wZSkpLHVybDpTdHJpbmcoYXdhaXQgcnVuKG5vZGUudXJsLHNjb3BlKSksaWR9KTtsYXN0PWlkO2J1dHRvbnMucHVzaCh7Ym9keTpbXSxzY29wZX0pO3JldHVybjt9CiAgICAgICAgY2FzZSJzdHlsZSI6aG9zdC5kcmF3KHt3aGF0OiJzdHlsZSIscHJvcGVydHk6U3RyaW5nKGF3YWl0IHJ1bihub2RlLnByb3BlcnR5LHNjb3BlKSksdmFsdWU6U3RyaW5nKGF3YWl0IHJ1bihub2RlLnZhbHVlLHNjb3BlKSl9KTtyZXR1cm47CiAgICAgICAgY2FzZSJwYWdlIjpob3N0LmRyYXcoe3doYXQ6InBhZ2UiLHZhbHVlOlN0cmluZyhhd2FpdCBydW4obm9kZS5uYW1lLHNjb3BlKSl9KTtyZXR1cm47CiAgICAgICAgY2FzZSJjb250YWluZXIiOmhvc3QuZHJhdyh7d2hhdDoiY29udGFpbmVyIixhY3Rpb246InN0YXJ0In0pO2F3YWl0IHJ1bihub2RlLmJvZHksc2NvcGUpO2hvc3QuZHJhdyh7d2hhdDoiY29udGFpbmVyIixhY3Rpb246ImVuZCJ9KTtyZXR1cm47CiAgICAgICAgY2FzZSJvbkNsaWNrIjppZihsYXN0PDApdGhyb3cgbmV3IEVycm9yKCJvbiBjbGljayBtdXN0IGNvbWUgYWZ0ZXIgYW4gZWxlbWVudCIpO2J1dHRvbnNbbGFzdF09e2JvZHk6bm9kZS5ib2R5LHNjb3BlfTtyZXR1cm47CiAgICAgICAgY2FzZSJidXR0b24iOntjb25zdCBpZD1idXR0b25zLmxlbmd0aDtob3N0LmRyYXcoe3doYXQ6ImJ1dHRvbiIsdmFsdWU6U3RyaW5nKGF3YWl0IHJ1bihub2RlLmxhYmVsLHNjb3BlKSksaWR9KTtsYXN0PWlkO2J1dHRvbnMucHVzaCh7Ym9keTpub2RlLmJvZHksc2NvcGV9KTtyZXR1cm47fQogICAgICAgIGNhc2Uibm90IjpyZXR1cm4gIWF3YWl0IHJ1bihub2RlLnZhbHVlLHNjb3BlKTsKICAgICAgICBjYXNlIm9wIjp7Y29uc3QgYT1hd2FpdCBydW4obm9kZS5sZWZ0LHNjb3BlKTtpZihub2RlLm9wPT09ImFuZCImJiFhKXJldHVybiBmYWxzZTtpZihub2RlLm9wPT09Im9yIiYmYSlyZXR1cm4gdHJ1ZTtyZXR1cm4gb3BzW25vZGUub3BdKGEsYXdhaXQgcnVuKG5vZGUucmlnaHQsc2NvcGUpKTt9CiAgICAgICAgY2FzZSJhc2siOnJldHVybiBzY29wZS5hbnN3ZXI9YXdhaXQgaG9zdC5hc2soU3RyaW5nKGF3YWl0IHJ1bihub2RlLnByb21wdCxzY29wZSkpKTsKICAgICAgICBjYXNlInJlcGVhdCI6e2NvbnN0IG49YXdhaXQgcnVuKG5vZGUudGltZXMsc2NvcGUpO2ZvcihsZXQgaT0wO2k8bjtpKyspYXdhaXQgcnVuKG5vZGUuYm9keSxzY29wZSk7cmV0dXJuO30KICAgICAgICBjYXNlImlmIjphd2FpdCBydW4oYXdhaXQgcnVuKG5vZGUudGVzdCxzY29wZSk/bm9kZS5ib2R5Om5vZGUub3RoZXIsc2NvcGUpO3JldHVybjsKICAgICAgICBjYXNlIndoaWxlIjp7bGV0IGd1YXJkPTA7d2hpbGUoYXdhaXQgcnVuKG5vZGUudGVzdCxzY29wZSkpe2lmKCsrZ3VhcmQ+MTAwMDAwKXRocm93IG5ldyBFcnJvcigiTG9vcCBzdG9wcGVkOiB0b28gbWFueSByZXBldGl0aW9ucy4iKTthd2FpdCBydW4obm9kZS5ib2R5LHNjb3BlKTt9cmV0dXJuO30KICAgICAgICBjYXNlImZ1bmMiOnNjb3BlW25vZGUubmFtZV09ey4uLm5vZGUsc2NvcGV9O3JldHVybjsKICAgICAgICBjYXNlInJldHVybiI6dGhyb3cgbmV3IFJldHVybihhd2FpdCBydW4obm9kZS52YWx1ZSxzY29wZSkpOwogICAgICAgIGNhc2UiY2FsbCI6e2NvbnN0IGZuPWZpbmQoc2NvcGUsbm9kZS5uYW1lKVtub2RlLm5hbWVdO2lmKGZuPy50eXBlIT09ImZ1bmMiKXRocm93IG5ldyBFcnJvcignIicrbm9kZS5uYW1lKyciIGlzIG5vdCBhIGZ1bmN0aW9uJyk7Y29uc3QgbG9jYWw9T2JqZWN0LmNyZWF0ZShmbi5zY29wZSk7Zm9yKGxldCBpPTA7aTxmbi5wYXJhbXMubGVuZ3RoO2krKylsb2NhbFtmbi5wYXJhbXNbaV1dPWF3YWl0IHJ1bihub2RlLmFyZ3NbaV0/P3t0eXBlOiJ2YWx1ZSIsdmFsdWU6MH0sc2NvcGUpO3RyeXthd2FpdCBydW4oZm4uYm9keSxsb2NhbCk7fWNhdGNoKGUpe2lmKGUgaW5zdGFuY2VvZiBSZXR1cm4pcmV0dXJuIGUudmFsdWU7dGhyb3cgZTt9cmV0dXJuIDA7fQogICAgICB9CiAgICB9CiAgICBjb25zdCBwcm9ncmFtPXBhcnNlKGxleChzb3VyY2UpKTthd2FpdCBydW4ocHJvZ3JhbSxyb290KTsKICAgIHJldHVybntydW5DbGljazphc3luYyBpZD0+e2NvbnN0IGI9YnV0dG9uc1tpZF07aWYoYilhd2FpdCBydW4oYi5ib2R5LGIuc2NvcGUpO30sYnV0dG9uQ291bnQ6YnV0dG9ucy5sZW5ndGgsc2NvcGU6cm9vdH07CiAgfQogIGdsb2JhbC5TcGFya0NvcmU9e2xleCxwYXJzZSxleGVjdXRlLGNyZWF0ZVNlc3Npb246KCk9Pih7c2NvcGU6T2JqZWN0LmNyZWF0ZShudWxsKX0pfTsKfSkod2luZG93KTsK";
  function exportWebsite(){
    const source=readSource();
    const coreCode=decodeURIComponent(Array.from(atob(EMBEDDED_SPARK_CORE),c=>"%"+c.charCodeAt(0).toString(16).padStart(2,"0")).join(""));
    const runtime='(function(){const source=__SPARK_SOURCE__;const root=document.body;let stack=[root],last=null,engine=null;document.body.style.cssText="margin:0;padding:24px;min-height:100vh;box-sizing:border-box;font-family:system-ui,Arial,sans-serif";function draw({what,value,id,url,action,property}){if(what==="page"){document.title=value;root.replaceChildren();stack=[root];last=null;return;}if(what==="title"||what==="window"){document.title=value;return;}if(what==="background"){root.style.background=value;return;}if(what==="container"){if(action==="start"){const box=document.createElement("div");box.style.cssText="padding:16px;margin:12px 0;border:1px solid #ccd2dc;border-radius:10px";stack[stack.length-1].append(box);stack.push(box);}else if(stack.length>1)stack.pop();return;}if(what==="style"){if(last)last.style.setProperty(property,value);return;}let el;if(what==="heading")el=document.createElement("h1");else if(what==="text")el=document.createElement("p");else if(what==="button")el=document.createElement("button");else if(what==="image"){el=document.createElement("img");el.src=value;el.alt="";}else if(what==="link"){el=document.createElement("a");el.href=url;el.textContent=value;}else if(what==="input"){el=document.createElement("input");el.placeholder=value;el.type="text";}else return;if(!["image","link","input"].includes(what))el.textContent=value;if(what==="button"){el.type="button";el.style.cssText="padding:10px 18px;margin:6px 0;border:0;border-radius:7px;background:#2563eb;color:white;cursor:pointer";}if(id!==undefined)el.dataset.sparkId=String(id);stack[stack.length-1].append(el);last=el;}const host={print:value=>console.log(value),ask:question=>{const answer=window.prompt(question)??"";return answer!==""&&!Number.isNaN(Number(answer))?Number(answer):answer;},draw,shouldStop:()=>false};SparkCore.execute(source,host).then(result=>{engine=result;document.addEventListener("click",event=>{const el=event.target.closest("[data-spark-id]");if(el&&engine)engine.runClick(Number(el.dataset.sparkId)).catch(error=>console.error(error));});}).catch(error=>{const pre=document.createElement("pre");pre.textContent="Spark error: "+error.message;root.append(pre);console.error(error);});})();';
    const boot=runtime.replace("__SPARK_SOURCE__",JSON.stringify(source));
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
    if(command==="/help"){log("Terminal commands: /help, /clear, /run, /stop. You can also type Spark statements, e.g. print \"Hello!\"");return;}
    if(command==="/clear"){output.textContent="";return;}
    if(command==="/run"){run();return;}
    if(command==="/stop"){stop();log("[Stopped]");return;}
    log("> "+command);
    try{
      const result=await SparkCore.execute(command,{print:log,ask,draw,shouldStop:()=>false},terminalSession);
      terminalEngine=result;
    }catch(error){log("Error: "+error.message);}
  }
  terminal.addEventListener("keydown",event=>{
    if(event.key!=="Enter")return;event.preventDefault();const value=terminal.value;terminal.value="";
    if(waitingForInput){log("> "+value);const resolve=waitingForInput;waitingForInput=null;terminal.placeholder="Enter a Spark CLI command… (try /help)";resolve(value);}
    else terminalCommand(value);
  });
  $("export").onclick=exportWebsite;$("new").onclick=newFile;$("open").onclick=openFile;$("save").onclick=saveFile;$("run").onclick=run;$("stop").onclick=()=>{stop();log("[Stopped]");};
  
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
    ['heading', 'Adds a large heading to the webpage.', 'heading "Welcome"'],
    ['text', 'Adds a normal paragraph of text.', 'text "press the button"'],
    ['button', 'Creates a button that runs its block when clicked.', 'button "click me" {\n  print "clicked"\n}']
  ];
  const docKinds = {'print':'output','ask':'output','let / var':'vars','if / else':'flow','is / !is':'flow','and / or / not':'flow','repeat':'flow','while':'flow','func / return':'func','window':'elements','page':'elements','title':'elements','heading':'elements','text':'elements','image':'elements','link':'elements','input':'elements','container':'elements','button':'elements','on click':'behavior','background':'styling','style':'styling'};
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
  paint();updateName();terminal.placeholder="Enter a Spark CLI command… (try /help)";clearPreview();
})();

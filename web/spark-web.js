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
  $("new").onclick=newFile;$("open").onclick=openFile;$("save").onclick=saveFile;$("run").onclick=run;$("stop").onclick=()=>{stop();log("[Stopped]");};
  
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

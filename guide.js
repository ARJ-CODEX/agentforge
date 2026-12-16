/* Complete in-app user guide by A.R.J. */
(() => {
  const guideText = "# AgentForge User Guide\n\nAgentForge is a private AI agent workspace by A.R.J for Android, Windows, web, and PWA use.\n\n## 1. First start\n1. Open AgentForge.\n2. Use **Demo / Connection Test** to explore safely without an API key. Demo output is a local test result, not real AI.\n3. Open **Providers** when you are ready to connect a real model.\n\n## 2. Connect an AI provider\n- **OpenAI-compatible API:** enter the provider base URL, API key, and model name.\n- **Ollama:** enter your local or private-network Ollama address and model name.\n- Public URLs must use HTTPS. Plain HTTP is accepted only for localhost or private-network addresses.\n- API keys stay in the local app/browser profile and are excluded from exports. Use restricted keys and protect your unlocked device.\n\n## 3. Agents and chat\n- Create specialist agents with separate instructions and provider/model settings.\n- Select an agent, start a conversation, and cancel a running response when needed.\n- Conversation history is stored locally and bounded for performance.\n\n## 4. Prompt library\n- Save, edit, duplicate, delete, favorite, search, tag, and categorize prompts.\n- Use variables and templates for reusable prompts.\n- Drafts autosave. History, import, and export are available.\n- Send a prompt to Chat, Create, or agent instructions with one tap.\n\n## 5. Memory and knowledge\n- Save important facts as memories; pin and tag them.\n- Add documents to the local knowledge base and search relevant passages.\n- Review stored information regularly and delete anything you no longer need.\n\n## 6. Tasks and workflows\n- Create tasks and repeatable multi-step workflows.\n- Run one workflow at a time, review each result, and cancel safely when needed.\n- Closing or cancelling work aborts active requests and clears timers.\n\n## 7. Built-in tools and MCP\n- Built-in tools include calculator, date/time, text transforms, and quick memory.\n- Remote MCP servers connect through Streamable HTTP.\n- Review every MCP tool call and approve it before execution. Approval is always required and cannot be disabled.\n- Disabled MCP servers cannot connect or run tools until you enable them again.\n- Desktop `stdio` MCP servers need a bridge that exposes them through Streamable HTTP; they cannot run directly inside Android or a browser sandbox.\n\n## 8. Code Studio\n- Open **Code Studio** from the main menu. Create a Web, Node, Python, or blank project, or import text files, a JSON bundle, a ZIP project, or a public GitHub repository.\n- Use Explorer to filter folders/files, Quick Open (`Ctrl/Cmd+P`), tabs, line numbers, syntax preview, outline, snippets, and checkpoints.\n- Drafts autosave locally for crash recovery. **Save** (`Ctrl/Cmd+S`) marks the saved version. Back asks Save/Discard/Stay only when unsaved drafts exist.\n- Search and replace across the active file or whole project. Review the count and checkpoint before project-wide replacement.\n- AI actions include Explain, Refactor, Fix bugs, Generate tests, and Review. Choose active-file, open-files, or capped whole-project context. Secret files are excluded and likely inline secrets are redacted.\n- Refactor, fix, and test proposals appear as a diff. Nothing is applied until you choose **Apply proposal**; applying creates a checkpoint and an unsaved draft. Use Undo/Redo or restore a checkpoint if needed.\n- If you edit the target file after a proposal is generated, the proposal becomes stale and applying is blocked. Reject it and run AI again so newer edits are never overwritten.\n- Importing a GitHub repository that is already in Code Studio asks whether to replace the existing project or import a separate copy.\n- Export a project as JSON or ZIP. Secret-like files are excluded. Import validates paths, sizes, binary content, and entry counts.\n- The command planner suggests and risk-scores commands from project files. Browser and Android do not execute shell commands. Copy a command to your own terminal, or send it to a connected MCP tool only after explicit approval; output appears in the project log.\n- Code Studio is not a full language-server IDE: it has no debugger, integrated terminal, semantic IntelliSense, or Git push. Use checkpoints and exports as backups.\n\n## 9. Create studio\n- Generate images, video jobs, audio, and written content through configured APIs.\n- Use templates, negative prompts, size, aspect ratio, duration, voice, and format controls where supported.\n- Track progress in the queue; cancel or retry jobs.\n- Preview, play, inspect metadata, download, or export finished media.\n- If a provider does not support a media type, AgentForge reports that honestly instead of creating fake output.\n\n## 10. Backup and data safety\n- Export a backup before major changes or device migration.\n- Exports exclude API keys and MCP authorization headers. Secret-like files are excluded and known inline secret patterns in exported code are redacted; still review exports before sharing them.\n- Settings shows the local workspace size and browser quota estimate. Export a backup before large imports.\n- Choose the dark or light theme in Settings. The choice is stored locally.\n- Import only backups you trust; imported data is validated and capped.\n- Delete local data from settings when you want a clean workspace.\n\n## 11. Navigation\n- Use the menu, Back, and Close controls.\n- Escape closes panels where supported.\n- AgentForge asks before discarding unsaved information only when data could be lost.\n\n## 12. Troubleshooting\n- **Provider error:** check URL, model name, key permissions, quota, and network access.\n- **Ollama not reachable:** confirm Ollama is running and the device can reach the computer on the same network.\n- **MCP error:** confirm the server supports Streamable HTTP and check authorization headers.\n- **Code import rejected:** use supported text files within size limits; secret, binary, and path-traversal entries are excluded.\n- **GitHub import failed:** confirm the repository is public and try again later if the unauthenticated rate limit was reached.\n- **Media unsupported:** choose a provider/model that supports that media endpoint.\n- **Storage warning:** export a backup, remove large media/history, then retry.\n- **Unreadable stored data:** AgentForge keeps a quarantined copy in local storage and starts a clean workspace instead of silently overwriting the original data.\n- **Update available:** when a new PWA version is ready, AgentForge asks before reloading. Code drafts are autosaved locally.\n\n## 13. Platform notes\n- Web/PWA works offline after the first successful load.\n- Android release signing requires the owner's stable keystore.\n- Windows builds are unsigned unless the owner supplies a code-signing certificate.\n\n## License\nProprietary A.R.J License. All rights reserved. See `LICENSE`.\n\nA.R.J\n";
  const button=document.createElement('button');button.className='arj-guide-button';button.type='button';button.textContent='Guide';button.setAttribute('aria-label','Open complete user guide');
  let backdrop=null,lastFocus=null;
  function close(){if(!backdrop)return;backdrop.remove();backdrop=null;document.removeEventListener('keydown',onKey,true);if(lastFocus&&document.contains(lastFocus))lastFocus.focus();}
  function onKey(event){
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
    if(event.key==='Tab'&&backdrop){
      const focusable=[...backdrop.querySelectorAll('button')].filter(node=>!node.disabled);
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    }
  }
  function appendInline(parent,text){
    const pattern=/(\*\*([^*]+)\*\*)|(`([^`]+)`)/g;let last=0,match;
    while((match=pattern.exec(text))){
      if(match.index>last)parent.append(document.createTextNode(text.slice(last,match.index)));
      const node=document.createElement(match[2]?'strong':'code');
      node.textContent=match[2]||match[3];parent.append(node);
      last=match.index+match[0].length;
    }
    if(last<text.length)parent.append(document.createTextNode(text.slice(last)));
  }
  function renderGuide(body){
    let list=null;
    for(const rawLine of guideText.split('\n')){
      const line=rawLine.trim();
      if(!line){list=null;continue;}
      if(line.startsWith('# ')){list=null;const h=document.createElement('h2');appendInline(h,line.slice(2));body.append(h);continue;}
      if(line.startsWith('## ')){list=null;const h=document.createElement('h3');appendInline(h,line.slice(3));body.append(h);continue;}
      const bullet=/^-\s+(.*)$/.exec(line);const numbered=/^\d+\.\s+(.*)$/.exec(line);
      if(bullet||numbered){
        const tag=numbered?'ol':'ul';
        if(!list||list.tagName!==tag.toUpperCase()){list=document.createElement(tag);body.append(list);}
        const item=document.createElement('li');appendInline(item,(bullet||numbered)[1]);list.append(item);continue;
      }
      list=null;const paragraph=document.createElement('p');appendInline(paragraph,line);body.append(paragraph);
    }
  }
  function open(){
    if(backdrop)return;
    lastFocus=document.activeElement;backdrop=document.createElement('div');backdrop.className='arj-guide-backdrop';
    const panel=document.createElement('section');panel.className='arj-guide-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Complete user guide');
    const head=document.createElement('div');head.className='arj-guide-head';
    const back=document.createElement('button');back.type='button';back.textContent='← Back';back.addEventListener('click',close);
    const title=document.createElement('strong');title.textContent='Complete Guide';
    const closeButton=document.createElement('button');closeButton.type='button';closeButton.textContent='Close ✕';closeButton.addEventListener('click',close);
    head.append(back,title,closeButton);
    const body=document.createElement('div');body.className='arj-guide-body';renderGuide(body);
    panel.append(head,body);backdrop.append(panel);backdrop.addEventListener('click',event=>{if(event.target===backdrop)close();});
    document.body.append(backdrop);document.addEventListener('keydown',onKey,true);closeButton.focus();}
  button.addEventListener('click',open);document.body.append(button);
})();

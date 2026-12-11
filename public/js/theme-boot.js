/* Applies the saved light/dark choice before first paint so the page never flashes the wrong theme. */
try{var t=localStorage.getItem("qurio.theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}

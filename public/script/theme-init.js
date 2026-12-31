/* Sets the theme before the page paints. */
(function(){var t;try{t=localStorage.getItem("ocda-theme")}catch(e){}if(t!=="light"&&t!=="dark")t=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.setAttribute("data-theme",t)})();

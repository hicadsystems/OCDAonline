/* Admin console: sidebar highlight. */
(function () {
  // Keep the sidebar highlight in step when moving between reports and other sections
  document.querySelectorAll(".tab-sub-button").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll(".tab-button.active-tab").forEach(function (x) { x.classList.remove("active-tab"); });
      document.getElementById("receiptTabBtn").classList.add("active-tab");
    });
  });
  document.querySelectorAll(".tab-button").forEach(function (b) {
    b.addEventListener("click", function () {
      document.getElementById("receiptTabBtn").classList.remove("active-tab");
      document.querySelectorAll(".tab-sub-button.bg-gray-200").forEach(function (x) { x.classList.remove("bg-gray-200"); });
    });
  });
})();

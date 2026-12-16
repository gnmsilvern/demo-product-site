// PicklePager :: tiny bits of 90s interactivity. No frameworks, no tracking.
(function () {
  "use strict";

  // Footer year
  var year = document.querySelector(".js-year");
  if (year) year.textContent = String(new Date().getFullYear());

  // "Visitor counter": a just-for-fun number kept in this browser only.
  var counter = document.querySelector(".js-counter");
  if (counter) {
    var key = "picklepager-visits";
    var n = 1997;
    try {
      n = parseInt(localStorage.getItem(key) || "1996", 10) + 1;
      localStorage.setItem(key, String(n));
    } catch (e) { /* storage blocked: keep the default */ }
    counter.textContent = String(n).padStart(7, "0");
  }

  // Demo "Join" buttons in the mock screenshot
  document.querySelectorAll(".js-join").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var spots = btn.parentElement.querySelector(".spots");
      var left = parseInt(spots.getAttribute("data-spots"), 10);
      if (btn.classList.contains("is-pressed")) {
        left += 1;
        btn.classList.remove("is-pressed");
        btn.textContent = "Join";
      } else {
        if (left <= 0) return;
        left -= 1;
        btn.classList.add("is-pressed");
        btn.textContent = "You're in!";
      }
      spots.setAttribute("data-spots", String(left));
      spots.textContent = left === 0 ? "Full! Waitlist open" : left + (left === 1 ? " spot left" : " spots left");
      spots.classList.toggle("is-low", left <= 1);
    });
  });

  // Demo "Post game" form in the mock screenshot
  var form = document.querySelector(".js-post");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var msg = form.querySelector(".postform__msg");
      msg.textContent = "Posted! Paging nearby players...";
      setTimeout(function () { msg.textContent = "3 players paged. ✓"; }, 1400);
    });
  }

  // Mark the low-spot games on load
  document.querySelectorAll(".spots").forEach(function (s) {
    s.classList.toggle("is-low", parseInt(s.getAttribute("data-spots"), 10) <= 1);
  });
})();

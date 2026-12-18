/* The wiki page: the # by a heading copies that section's link, to paste on the board or anywhere. */
(function () {
    'use strict';
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a.anchor');
        if (!a) return;
        var url = location.origin + location.pathname + a.getAttribute('href');
        history.replaceState(null, '', a.getAttribute('href'));
        if (navigator.clipboard) {
            e.preventDefault();
            navigator.clipboard.writeText(url).then(function () {
                a.textContent = 'link copied';
                a.classList.add('copied');
                setTimeout(function () { a.textContent = '#'; a.classList.remove('copied'); }, 1600);
            }, function () {});
            var h = a.parentNode; h.scrollIntoView({ block: 'start' });
        }
    });
})();

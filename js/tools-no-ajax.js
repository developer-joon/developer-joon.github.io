// Tool pages run their own scripts, which the ajax page loader does not execute.
// Mark /tools/ links before the ajax click handler sees them so they load normally.
(function () {
	'use strict';
	document.addEventListener('click', function (event) {
		var link = event.target.closest && event.target.closest('a[href]');
		if (!link) return;
		var href = link.getAttribute('href');
		if (href && (href === '/tools' || href.indexOf('/tools/') === 0)) {
			link.classList.add('js-no-ajax');
		}
	}, true);
})();

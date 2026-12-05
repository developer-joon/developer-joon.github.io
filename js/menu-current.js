(function (window) {
	'use strict';

	function readList(link, attribute) {
		var raw = link.getAttribute(attribute);
		if (!raw) return [];

		try {
			var value = JSON.parse(raw);
			return Array.isArray(value) ? value.filter(function (item) {
				return typeof item === 'string';
			}) : [];
		} catch (error) {
			return [];
		}
	}

	function matchesPrefix(pathname, prefixes) {
		return prefixes.some(function (prefix) {
			return pathname.slice(0, prefix.length) === prefix;
		});
	}

	function linkPathname(link) {
		return link.pathname || link.getAttribute('href');
	}

	window.applyMenuCurrentState = function (root) {
		var bodyPath = window.document.body && window.document.body.getAttribute('data-page-url');
		var currentPath = String(bodyPath || window.location.pathname || '').split(/[?#]/)[0];
		var links = root.querySelectorAll('.menu__list__item__link');

		Array.prototype.forEach.call(links, function (link) {
			var paths = readList(link, 'data-current-paths');
			var prefixes = readList(link, 'data-current-prefixes');
			var excludePaths = readList(link, 'data-current-exclude-paths');
			var excludePrefixes = readList(link, 'data-current-exclude-prefixes');
			var hasFamilyPolicy = paths.length > 0 || prefixes.length > 0;
			var included = paths.indexOf(currentPath) >= 0 || matchesPrefix(currentPath, prefixes);
			var excluded = excludePaths.indexOf(currentPath) >= 0 || matchesPrefix(currentPath, excludePrefixes);
			var current = hasFamilyPolicy ? included && !excluded : linkPathname(link) === currentPath;

			link.classList.toggle('active-link', current);
			if (current) link.setAttribute('aria-current', 'page');
			else link.removeAttribute('aria-current');
		});
	};
}(window));

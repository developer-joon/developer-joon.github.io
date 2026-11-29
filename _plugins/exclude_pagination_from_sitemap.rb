# frozen_string_literal: true

Jekyll::Hooks.register :site, :pre_render do |site|
  pagination_url = %r{\A/blog/page(?:[2-9]|[1-9]\d+)/\z}

  site.pages.each do |page|
    page.data["sitemap"] = false if pagination_url.match?(page.url)
  end
end

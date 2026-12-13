#!/usr/bin/env ruby
# frozen_string_literal: true

require "json"
require "jekyll"
require "rexml/document"

ROOT = File.expand_path("..", __dir__)
MATRIX_PATH = File.join(ROOT, "scripts/fixtures/menu-route-matrix.json")
HEADER_PATH = File.join(ROOT, "_includes/header.html")

config = Jekyll.configuration(
  "source" => ROOT,
  "destination" => File.join(ROOT, ".jekyll-menu-render-unused"),
  "disable_disk_cache" => true,
  "quiet" => true,
  "plugins" => []
)
site = Jekyll::Site.new(config)
site.read
renderer = site.liquid_renderer.file(HEADER_PATH)
renderer.parse(File.read(HEADER_PATH))
matrix = JSON.parse(File.read(MATRIX_PATH))

failures = []

matrix.each do |expectation|
  pathname = expectation.fetch("pathname")
  payload = site.site_payload.to_h.merge("page" => { "url" => pathname })
  rendered = renderer.render!(payload, registers: { site: site })
  menu_markup = rendered[/<ul class="menu__list">.*?<\/ul>/m]
  raise "Rendered header has no menu list for #{pathname}" unless menu_markup

  document = REXML::Document.new(menu_markup)
  links = REXML::XPath.match(document, ".//a")
  by_label = links.group_by { |link| link.text.to_s.strip }

  community_links = by_label.fetch("Community", [])
  unless community_links.length == 1
    failures << "#{pathname}: expected exactly one \"Community\" link, found #{community_links.length}"
    next
  end
  failures << "#{pathname}: unexpected Data Atlas link" if by_label.key?("Data Atlas")

  community = community_links.first
  expected_current = expectation.fetch("communityCurrent")
  classes = community.attributes["class"].to_s.split
  active = classes.include?("active-link")
  aria = community.attributes["aria-current"]
  failures << "#{pathname}: Community active-link was #{active}, expected #{expected_current}" unless active == expected_current
  expected_aria = expected_current ? "page" : nil
  failures << "#{pathname}: Community aria-current was #{aria.inspect}, expected #{expected_aria.inspect}" unless aria == expected_aria
end

unless failures.empty?
  warn failures.join("\n")
  exit 1
end

puts "Verified actual Jekyll menu rendering for #{matrix.length} routes"

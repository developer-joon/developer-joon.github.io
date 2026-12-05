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

  ["Data Atlas", "Community"].each do |label|
    count = by_label.fetch(label, []).length
    failures << "#{pathname}: expected exactly one #{label.inspect} link, found #{count}" unless count == 1
  end
  next unless by_label.fetch("Data Atlas", []).length == 1 && by_label.fetch("Community", []).length == 1

  data_atlas = by_label.fetch("Data Atlas").first
  community = by_label.fetch("Community").first

  if data_atlas.attributes["href"] != "/data/"
    failures << "#{pathname}: Data Atlas href was #{data_atlas.attributes['href'].inspect}"
  end
  failures << "#{pathname}: Data Atlas label was not exact" unless data_atlas.text == "Data Atlas"
  data_classes = data_atlas.attributes["class"].to_s.split
  failures << "#{pathname}: Data Atlas must have js-no-ajax" unless data_classes.include?("js-no-ajax")

  {
    "Data Atlas" => [data_atlas, expectation.fetch("dataAtlasCurrent")],
    "Community" => [community, expectation.fetch("communityCurrent")]
  }.each do |label, (link, expected_current)|
    classes = link.attributes["class"].to_s.split
    active = classes.include?("active-link")
    aria = link.attributes["aria-current"]
    failures << "#{pathname}: #{label} active-link was #{active}, expected #{expected_current}" unless active == expected_current
    expected_aria = expected_current ? "page" : nil
    failures << "#{pathname}: #{label} aria-current was #{aria.inspect}, expected #{expected_aria.inspect}" unless aria == expected_aria
  end
end

unless failures.empty?
  warn failures.join("\n")
  exit 1
end

puts "Verified actual Jekyll menu rendering for #{matrix.length} routes"

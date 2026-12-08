# frozen_string_literal: true

require "minitest/autorun"
require_relative "../lib/pull_request_changed_files"

class PullRequestChangedFilesTest < Minitest::Test
  class FakeClient
    attr_reader :paths

    def initialize(responses)
      @responses = responses.dup
      @paths = []
    end

    def get(path)
      @paths << path
      raise "no queued response" if @responses.empty?

      result = @responses.shift
      raise result if result.is_a?(Exception)

      result
    end
  end

  def build(responses)
    client = FakeClient.new(responses)
    subject = PullRequestChangedFiles.new(
      repository: "Shopify/checkout-kit",
      pull_request: "123",
      token: "test-token",
      client: client
    )
    [subject, client]
  end

  def files_page(*names)
    names.map { |name| {"filename" => name} }
  end

  def full_page
    files_page(*Array.new(100) { |index| "file#{index}.ts" })
  end

  def test_paginates_across_multiple_pages
    subject, client = build([full_page, files_page("last.ts")])

    filenames = subject.filenames

    assert_equal 101, filenames.length
    assert_equal "last.ts", filenames.last
    assert_equal 2, client.paths.length
  end

  def test_stops_on_empty_page
    subject, client = build([full_page, []])

    assert_equal 100, subject.filenames.length
    assert_equal 2, client.paths.length
  end

  def test_rename_includes_the_path_removed_from_the_pull_request_base
    subject, = build([[{"filename" => "docs/archive.txt", "previous_filename" => "platforms/swift/Checkout.swift"}]])
    assert_equal ["docs/archive.txt", "platforms/swift/Checkout.swift"], subject.filenames
  end

  def test_returns_single_short_page
    subject, client = build([files_page("only.ts")])

    assert_equal ["only.ts"], subject.filenames
    assert_equal 1, client.paths.length
  end

  def test_requests_expected_paths
    subject, client = build([full_page, files_page("last.ts")])

    subject.filenames

    assert_equal "/repos/Shopify/checkout-kit/pulls/123/files?per_page=100&page=1", client.paths[0]
    assert_equal "/repos/Shopify/checkout-kit/pulls/123/files?per_page=100&page=2", client.paths[1]
  end

  def test_record_cap_is_incomplete_even_if_the_next_page_would_be_empty
    docs = files_page(*Array.new(100) { |index| "docs/README#{index}.md" })
    subject, client = build([*Array.new(30) { docs }, []])

    error = assert_raises(PullRequestChangedFiles::IncompleteList) { subject.filenames }
    assert_match(/3,000/, error.message)
    assert_equal 30, client.paths.length
  end

  def test_list_below_the_cap_remains_complete
    docs = files_page(*Array.new(100) { |index| "docs/README#{index}.md" })
    subject, = build([*Array.new(29) { docs }, docs.first(99)])
    assert_equal 2999, subject.filenames.length
  end

  def test_malformed_response_is_not_a_complete_empty_list
    subject, = build([{"message" => "unavailable"}])
    assert_raises(PullRequestChangedFiles::IncompleteList) { subject.filenames }
  end

  def test_rename_paths_do_not_count_twice_toward_the_record_cap
    renames = Array.new(100) { |i| {"filename" => "docs/new#{i}.md", "previous_filename" => "docs/old#{i}.md"} }
    subject, = build([*Array.new(15) { renames }, []])
    assert_equal 3000, subject.filenames.length
  end

  def test_propagates_client_errors
    subject, = build([RuntimeError.new("GitHub PR files request failed 503: unavailable")])

    error = assert_raises(RuntimeError) { subject.filenames }

    assert_match(/GitHub PR files request failed 503/, error.message)
  end
end

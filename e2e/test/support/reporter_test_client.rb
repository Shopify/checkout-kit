# frozen_string_literal: true

class ReporterTestClient
  attr_reader :gets, :posts, :patches

  def initialize(repository: "Shopify/checkout-kit", check_runs: [], comments: [], lookup_error: nil)
    @repository = repository
    @check_runs = check_runs
    @comments = comments
    @lookup_error = lookup_error
    @gets = []
    @posts = []
    @patches = []
  end

  def get(path)
    @gets << path
    if path.include?("/check-runs?")
      raise @lookup_error if @lookup_error

      {"check_runs" => @check_runs}
    elsif path == "/repos/#{@repository}/issues/1/comments?per_page=100&page=1"
      @comments
    else
      raise "Unexpected GET: #{path}"
    end
  end

  def post_json(path, body)
    @posts << [path, body]
    {}
  end

  def patch_json(path, body)
    @patches << [path, body]
    {}
  end
end

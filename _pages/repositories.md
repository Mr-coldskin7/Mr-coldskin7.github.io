---
layout: page
permalink: /repositories/
title: repositories
description: 我的 GitHub 主页与项目。
nav: true
nav_order: 4
---

{% if site.data.repositories.github_users %}

## GitHub users

<div class="repositories d-flex flex-wrap flex-md-row flex-column justify-content-between align-items-center">
  {% comment %}
    Inline instead of repository/repo_user.liquid so the card can pass
    hide_rank=true (no letter grade). locale=cn: the stats service has no "zh".
  {% endcomment %}
  {% assign stats_url = site.external_services.github_readme_stats_url | default: 'https://github-stats-extended.vercel.app' %}
  {% for user in site.data.repositories.github_users %}
    {% capture card_query %}username={{ user }}&locale=cn&show_icons=true&hide_rank=true{% endcapture %}
    <div class="repo p-2 text-center">
      <a href="https://github.com/{{ user }}">
        <img class="only-light w-100" alt="{{ user }}" src="{{ stats_url }}/api/?{{ card_query }}&theme={{ site.repo_theme_light }}" onerror="this.closest('.repo').style.display='none'">
        <img class="only-dark w-100" alt="{{ user }}" src="{{ stats_url }}/api/?{{ card_query }}&theme={{ site.repo_theme_dark }}" onerror="this.closest('.repo').style.display='none'">
      </a>
    </div>
  {% endfor %}
</div>

---

{% if site.repo_trophies.enabled %}
{% for user in site.data.repositories.github_users %}
{% if site.data.repositories.github_users.size > 1 %}

  <h4>{{ user }}</h4>
  {% endif %}
  <div class="repositories d-flex flex-wrap flex-md-row flex-column justify-content-between align-items-center">
  {% include repository/repo_trophies.liquid username=user %}
  </div>

---

{% endfor %}
{% endif %}
{% endif %}

{% if site.data.repositories.github_repos %}

## GitHub Repositories

<div class="repositories d-flex flex-wrap flex-md-row flex-column justify-content-between align-items-center">
  {% for repo in site.data.repositories.github_repos %}
    {% include repository/repo.liquid repository=repo %}
  {% endfor %}
</div>
{% endif %}

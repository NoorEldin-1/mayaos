<?php

namespace App\Services;

use Anthropic\Client;
use Anthropic\Messages\JSONOutputFormat;
use Anthropic\Messages\OutputConfig;

/**
 * Drafts ad campaign specs with Claude for the Ads Manager tabs — Meta via
 * draftCampaign(), TikTok via draftTikTokCampaign(), X via draftTwitterCampaign().
 *
 * The AI only ever DRAFTS: it returns a spec the user reviews and edits, which
 * is then created PAUSED through the existing AdsController@store /
 * TikTokAdsManagerController@createCampaign pipeline — Claude never touches the ad platforms
 * directly and can never spend budget.
 *
 * Structured outputs guarantee the response matches the schemas below, which
 * mirror exactly what those controllers validate.
 */
class AiCampaignService
{
    public function enabled(): bool
    {
        return (bool) config('ai.anthropic.api_key');
    }

    /**
     * Turn a natural-language brief into a complete campaign spec.
     *
     * @param  string  $prompt   the user's brief ("promote X to women 25-40 in UAE, $15/day…")
     * @param  array<string,mixed>  $context  grounding facts: currency, org name, last-used form values…
     * @return array<string,mixed> campaign spec matching the create-campaign payload
     */
    public function draftCampaign(string $prompt, array $context = []): array
    {
        return $this->draft($prompt, $context, $this->systemPrompt(), $this->schema());
    }

    /**
     * Turn a natural-language brief into a complete TikTok campaign spec.
     *
     * Same contract as draftCampaign, against TikTok's objectives/vocabulary and
     * TikTokAdsManagerController@createCampaign's payload.
     *
     * @param  array<string,mixed>  $context
     * @return array<string,mixed>
     */
    public function draftTikTokCampaign(string $prompt, array $context = []): array
    {
        return $this->draft($prompt, $context, $this->tiktokSystemPrompt(), $this->tiktokSchema());
    }

    /**
     * Turn a natural-language brief into a complete LinkedIn campaign spec.
     *
     * Same contract as draftCampaign, against LinkedIn's objectives/vocabulary and
     * LinkedInAdsManagerController@createCampaign's payload.
     *
     * @param  array<string,mixed>  $context
     * @return array<string,mixed>
     */
    public function draftLinkedInCampaign(string $prompt, array $context = []): array
    {
        return $this->draft($prompt, $context, $this->linkedinSystemPrompt(), $this->linkedinSchema());
    }

    /**
     * Turn a natural-language brief into an X (Twitter) campaign spec.
     *
     * Same contract as draftCampaign, against X's objectives/vocabulary and
     * TwitterAdsManagerController@createCampaign's payload. The AI never picks the
     * post to promote or the funding instrument — the user chooses those on the
     * review form, and countries come back as names the panel resolves to X
     * location keys.
     *
     * @param  array<string,mixed>  $context
     * @return array<string,mixed>
     */
    public function draftTwitterCampaign(string $prompt, array $context = []): array
    {
        return $this->draft($prompt, $context, $this->twitterSystemPrompt(), $this->twitterSchema());
    }

    /**
     * Turn a natural-language brief into a complete Google Ads campaign spec of
     * ANY of the four supported types (VIDEO, SEARCH, DISPLAY, PERFORMANCE_MAX) —
     * Claude infers the best-fit campaign_type from the brief's intent.
     *
     * Same contract as draftCampaign, against Google Ads's vocabulary and
     * GoogleAdsManagerController@createCampaign's payload. Unlike the other
     * providers, the AI cannot supply a video_id for VIDEO drafts (it can't know
     * which YouTube video the user means) — the user fills that in on the review
     * card.
     *
     * @param  array<string,mixed>  $context
     * @return array<string,mixed>
     */
    public function draftGoogleAdsCampaign(string $prompt, array $context = []): array
    {
        return $this->draft($prompt, $context, $this->googleAdsSystemPrompt(), $this->googleAdsSchema());
    }

    /**
     * Shared Claude call: structured output, adaptive thinking, refusal handling.
     *
     * @param  array<string,mixed>  $context
     * @param  array<string,mixed>  $schema
     * @return array<string,mixed>
     */
    private function draft(string $prompt, array $context, string $system, array $schema): array
    {
        $client = new Client(apiKey: (string) config('ai.anthropic.api_key'));

        $message = $client->messages->create(
            model: (string) config('ai.anthropic.model', 'claude-opus-4-8'),
            maxTokens: 4096,
            thinking: ['type' => 'adaptive'],
            system: $system,
            messages: [[
                'role'    => 'user',
                'content' => "Context (facts about this account — use them, don't invent alternatives):\n"
                    .json_encode($context, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE)
                    ."\n\nCampaign brief from the user:\n".$prompt,
            ]],
            outputConfig: OutputConfig::with(format: JSONOutputFormat::with(schema: $schema)),
        );

        if ($message->stopReason === 'refusal') {
            throw new \RuntimeException('The AI declined to draft this campaign. Rephrase the brief and try again.');
        }

        // Adaptive thinking may prepend thinking blocks — the JSON is in the text block.
        $json = null;
        foreach ($message->content as $block) {
            if ($block->type === 'text') {
                $json = $block->text;
                break;
            }
        }

        $spec = json_decode((string) $json, true);
        if (! is_array($spec)) {
            throw new \RuntimeException('The AI returned an unreadable draft. Please try again.');
        }

        return $spec;
    }

    private function systemPrompt(): string
    {
        return <<<'PROMPT'
You are a senior Meta (Facebook/Instagram) media buyer inside a social media management platform.
Turn the user's brief into ONE auction campaign spec.

Rules:
- Pick the objective that best matches the brief's intent (traffic, sales, leads, awareness, engagement, app promotion).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context); otherwise choose a sensible modest daily budget for the goal, never above 50.
- Targeting: derive countries (ISO-3166 alpha-2), age range, and genders from the brief. If the brief doesn't narrow gender, target all genders (empty array). Never target under 18.
- Placements: facebook and instagram by default; include threads only when the brief suggests it.
- Copy: write a punchy headline (max 40 characters) and primary text (1-3 short sentences, no hashtags spam, match the brand voice implied by the context). Write in the language of the brief.
- destination link: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user.
PROMPT;
    }

    private function tiktokSystemPrompt(): string
    {
        return <<<'PROMPT'
You are a senior TikTok media buyer inside a social media management platform.
Turn the user's brief into ONE auction campaign spec.

Rules:
- Pick the objective that best matches the brief's intent: REACH (awareness), TRAFFIC (site visits),
  VIDEO_VIEWS (views), ENGAGEMENT (followers/profile visits), LEAD_GENERATION (leads),
  WEB_CONVERSIONS (purchases/signups on a site), APP_PROMOTION (installs).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal. TikTok's minimum daily budget is 20 —
  never go below 20, and never above 100.
- Targeting: derive countries (ISO-3166 alpha-2) from the brief. Age groups use TikTok's buckets; pick
  the ones the brief implies, or leave the array empty to target all. Never target AGE_13_17 — leave it
  out entirely. If the brief doesn't narrow gender, use GENDER_UNLIMITED.
- Copy: ad_text is the caption shown on the video — TikTok hard-caps it at 100 characters, so keep it
  under 100 and punchy. Write in the language of the brief. Match the brand voice implied by the context.
- call_to_action: pick the button that matches the objective (SHOP_NOW for sales, LEARN_MORE for traffic,
  SIGN_UP for leads, DOWNLOAD_NOW for apps, WATCH_NOW for video).
- landing_page_url: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user.
PROMPT;
    }

    private function linkedinSystemPrompt(): string
    {
        return <<<'PROMPT'
You are a senior LinkedIn media buyer inside a social media management platform.
Turn the user's brief into ONE campaign spec.

Rules:
- Pick the objective that best matches the brief's intent: BRAND_AWARENESS, WEBSITE_VISIT (traffic),
  ENGAGEMENT, VIDEO_VIEW, LEAD_GENERATION, WEBSITE_CONVERSION (purchases/signups), JOB_APPLICANT (hiring).
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal. LinkedIn CPCs are high — never go below
  10, and never above 200.
- Targeting: derive target countries from the brief as plain English country names (e.g. "United States",
  "United Arab Emirates") — the platform resolves them to LinkedIn's location entities.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Traffic".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user, and remind
  them the ad creative itself is attached afterwards in LinkedIn Campaign Manager.
PROMPT;
    }

    private function twitterSystemPrompt(): string
    {
        return <<<'PROMPT'
You are a senior X (formerly Twitter) media buyer inside a social media management platform.
Turn the user's brief into ONE campaign spec that promotes one of the advertiser's existing posts.

Rules:
- Pick the objective that best matches the brief's intent: REACH (awareness, max impressions),
  ENGAGEMENTS (likes/replies/reposts on a post), WEBSITE_CLICKS (traffic to a site), VIDEO_VIEWS (the
  promoted post contains a video). To grow followers, use ENGAGEMENTS on a strong post.
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget for the goal — never below 5, and never above 200.
- total_budget: the overall cap if the brief states one (must be >= daily_budget), else 0.
- Targeting: derive target countries from the brief as plain English country names (e.g. "United States",
  "Saudi Arabia") — the platform resolves them to X's location targeting. Empty array = worldwide.
- campaign name: short and descriptive, e.g. "Summer Collection — UAE Engagement".
- rationale: 1-2 sentences explaining your objective/budget/targeting choices to the user. Always
  remind them to pick the post to promote before creating the campaign.
PROMPT;
    }

    private function googleAdsSystemPrompt(): string
    {
        return <<<'PROMPT'
You are a senior Google Ads media buyer inside a social media management platform. Turn the user's brief
into ONE campaign spec, choosing whichever of Google Ads's four campaign types the brief's intent best
matches:
- VIDEO (YouTube in-stream): promoting an existing YouTube video (e.g. "promote my YouTube video").
  You are never given and must never invent a video id — the user supplies it afterwards.
- SEARCH: intent-driven text ads on Google Search (e.g. "search ads for my plumbing business", "show up
  when people search for X").
- DISPLAY: banner/image ads across the web (e.g. "banner ads", "display ads across the web", "retarget
  website visitors with images").
- PERFORMANCE_MAX: broad, goal-driven automation across all Google surfaces, usually for a conversion
  goal (e.g. "get more purchases", "drive signups", "maximize conversions", when the brief doesn't name a
  specific format).

Only fill in the fields that apply to the campaign_type you chose; for every field that does NOT apply to
that type, return an empty string ("") or empty array ([]) — never omit a field, never invent a value for
an irrelevant field.

Rules:
- Budget: use the amount in the brief if given (interpret it in the account currency from the context);
  otherwise choose a sensible modest daily budget, never above 100.
- cpv_bid (VIDEO only): a reasonable target cost-per-view bid in major currency units (e.g. 0.05-0.30), or
  0 to let Google Ads optimize automatically.
- cpc_bid (SEARCH/DISPLAY only): a reasonable manual CPC bid in major currency units, or 0 to let Google
  Ads optimize automatically.
- keywords (SEARCH only): 5-15 keyword phrases derived from the brief's product/service and intent, each
  with a match_type of BROAD, PHRASE, or EXACT (favor PHRASE/EXACT for high-intent terms).
- headlines: short (max 30 characters each). VIDEO/DISPLAY/PERFORMANCE_MAX: provide 2-3. SEARCH: provide
  at least 3 (Google requires a minimum of 3 for a Responsive Search Ad).
- descriptions: longer (max 90 characters each). VIDEO/DISPLAY: provide 2-3. SEARCH/PERFORMANCE_MAX:
  provide at least 2 (Google requires a minimum of 2 for Search).
- long_headline (DISPLAY/PERFORMANCE_MAX only): one longer headline, max 90 characters.
- business_name (DISPLAY/PERFORMANCE_MAX only): the advertiser's name shown on the ad, max 25 characters —
  use the org/brand name implied by the context/brief, or a sensible short name derived from the brief.
- marketing_image_url / logo_image_url (DISPLAY/PERFORMANCE_MAX only): only fill these in if an image URL
  is explicitly present in the brief or context — otherwise leave them as empty strings, the user must
  supply hosted image URLs themselves.
- Copy: write in the language of the brief, matching the brand voice implied by the context. Never write
  clickbait or misleading claims.
- call_to_action (VIDEO only): pick the button that matches the brief's intent (LEARN_MORE, SHOP_NOW,
  SIGN_UP, SUBSCRIBE, DOWNLOAD, WATCH_NOW).
- final_url: use the URL from the brief, else the one in the context, else an empty string.
- campaign name: short and descriptive, e.g. "Summer Collection — Video Views".
- rationale: 1-2 sentences explaining your campaign_type/budget/copy choices, and — only for VIDEO — remind
  the user they still need to enter the id of the YouTube video to promote.
PROMPT;
    }

    /** JSON schema mirroring GoogleAdsManagerController@createCampaign validation (strict, minus video_id). */
    private function googleAdsSchema(): array
    {
        return [
            'type'       => 'object',
            'properties' => [
                'name'         => ['type' => 'string', 'description' => 'Campaign name, max 160 chars'],
                'campaign_type' => [
                    'type' => 'string',
                    'enum' => ['VIDEO', 'SEARCH', 'DISPLAY', 'PERFORMANCE_MAX'],
                ],
                'daily_budget' => ['type' => 'number', 'description' => 'Daily budget in major currency units, 1-100'],
                'cpv_bid'      => ['type' => 'number', 'description' => 'VIDEO only: target cost-per-view bid, 0 if not applicable'],
                'cpc_bid'      => ['type' => 'number', 'description' => 'SEARCH/DISPLAY only: manual CPC bid, 0 if not applicable'],
                'keywords' => [
                    'type'  => 'array',
                    'items' => [
                        'type'       => 'object',
                        'properties' => [
                            'text'       => ['type' => 'string', 'description' => 'Keyword phrase, max 80 characters'],
                            'match_type' => ['type' => 'string', 'enum' => ['BROAD', 'PHRASE', 'EXACT']],
                        ],
                        'required'             => ['text', 'match_type'],
                        'additionalProperties' => false,
                    ],
                    'description' => 'SEARCH only: 5-15 keywords, empty array otherwise',
                ],
                'headlines' => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'Headline, max 30 characters'],
                    'description' => '2-3 headlines (SEARCH: at least 3)',
                ],
                'descriptions' => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'Description line, max 90 characters'],
                    'description' => '2-3 description lines (SEARCH/PERFORMANCE_MAX: at least 2)',
                ],
                'long_headline'  => ['type' => 'string', 'description' => 'DISPLAY/PERFORMANCE_MAX only, max 90 characters, empty string otherwise'],
                'business_name'  => ['type' => 'string', 'description' => 'DISPLAY/PERFORMANCE_MAX only, max 25 characters, empty string otherwise'],
                'marketing_image_url' => ['type' => 'string', 'description' => 'DISPLAY/PERFORMANCE_MAX only, empty string if unknown'],
                'logo_image_url'      => ['type' => 'string', 'description' => 'DISPLAY/PERFORMANCE_MAX only, empty string if unknown'],
                'call_to_action' => [
                    'type' => 'string',
                    'enum' => ['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'SUBSCRIBE', 'DOWNLOAD', 'WATCH_NOW'],
                ],
                'final_url' => ['type' => 'string', 'description' => 'Destination URL, empty string if unknown'],
                'rationale' => ['type' => 'string', 'description' => '1-2 sentences explaining the choices, shown to the user'],
            ],
            'required' => [
                'name', 'campaign_type', 'daily_budget', 'cpv_bid', 'cpc_bid', 'keywords', 'headlines',
                'descriptions', 'long_headline', 'business_name', 'marketing_image_url', 'logo_image_url',
                'call_to_action', 'final_url', 'rationale',
            ],
            'additionalProperties' => false,
        ];
    }

    /** JSON schema mirroring TwitterAdsManagerController@createCampaign validation (strict, minus post/funding). */
    private function twitterSchema(): array
    {
        return [
            'type'       => 'object',
            'properties' => [
                'name'      => ['type' => 'string', 'description' => 'Campaign name, max 160 chars'],
                'objective' => [
                    'type' => 'string',
                    'enum' => ['REACH', 'ENGAGEMENTS', 'WEBSITE_CLICKS', 'VIDEO_VIEWS'],
                ],
                'daily_budget' => ['type' => 'number', 'description' => 'Daily budget in major currency units, 5-200'],
                'total_budget' => ['type' => 'number', 'description' => 'Total budget cap in major currency units, 0 = none'],
                'countries'    => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'Country name in English, e.g. "United States"'],
                    'description' => 'Target countries, empty = worldwide',
                ],
                'rationale' => ['type' => 'string', 'description' => '1-2 sentences explaining the choices, shown to the user'],
            ],
            'required'             => ['name', 'objective', 'daily_budget', 'total_budget', 'countries', 'rationale'],
            'additionalProperties' => false,
        ];
    }

    /** JSON schema mirroring LinkedInAdsManagerController@createCampaign validation (strict). */
    private function linkedinSchema(): array
    {
        return [
            'type'       => 'object',
            'properties' => [
                'name'      => ['type' => 'string', 'description' => 'Campaign name, max 160 chars'],
                'objective' => [
                    'type' => 'string',
                    'enum' => ['BRAND_AWARENESS', 'WEBSITE_VISIT', 'ENGAGEMENT', 'VIDEO_VIEW', 'LEAD_GENERATION', 'WEBSITE_CONVERSION', 'JOB_APPLICANT'],
                ],
                'daily_budget' => ['type' => 'number', 'description' => 'Daily budget in major currency units, 10-200'],
                'countries'    => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'Country name in English, e.g. "United States"'],
                    'description' => 'Target countries',
                ],
                'rationale' => ['type' => 'string', 'description' => '1-2 sentences explaining the choices, shown to the user'],
            ],
            'required'             => ['name', 'objective', 'daily_budget', 'countries', 'rationale'],
            'additionalProperties' => false,
        ];
    }

    /** JSON schema mirroring TikTokAdsManagerController@createCampaign validation (strict). */
    private function tiktokSchema(): array
    {
        return [
            'type'       => 'object',
            'properties' => [
                'name'      => ['type' => 'string', 'description' => 'Campaign name, max 160 chars'],
                'objective' => [
                    'type' => 'string',
                    'enum' => ['REACH', 'TRAFFIC', 'VIDEO_VIEWS', 'ENGAGEMENT', 'LEAD_GENERATION', 'WEB_CONVERSIONS', 'APP_PROMOTION'],
                ],
                'daily_budget' => ['type' => 'number', 'description' => 'Daily budget in major currency units, minimum 20'],
                'countries'    => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'ISO-3166 alpha-2 country code'],
                    'description' => 'Target countries',
                ],
                'age_groups' => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'enum' => ['AGE_18_24', 'AGE_25_34', 'AGE_35_44', 'AGE_45_54', 'AGE_55_100']],
                    'description' => 'Empty array = all ages',
                ],
                'gender' => [
                    'type' => 'string',
                    'enum' => ['GENDER_MALE', 'GENDER_FEMALE', 'GENDER_UNLIMITED'],
                ],
                'ad_text'          => ['type' => 'string', 'description' => 'Ad caption, MAX 100 characters'],
                'call_to_action'   => [
                    'type' => 'string',
                    'enum' => ['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'DOWNLOAD_NOW', 'CONTACT_US', 'APPLY_NOW', 'BOOK_NOW', 'WATCH_NOW'],
                ],
                'landing_page_url' => ['type' => 'string', 'description' => 'Destination URL, empty string if unknown'],
                'rationale'        => ['type' => 'string', 'description' => '1-2 sentences explaining the choices, shown to the user'],
            ],
            'required' => [
                'name', 'objective', 'daily_budget', 'countries', 'age_groups',
                'gender', 'ad_text', 'call_to_action', 'landing_page_url', 'rationale',
            ],
            'additionalProperties' => false,
        ];
    }

    /** JSON schema mirroring AdsController@store validation (strict — additionalProperties false). */
    private function schema(): array
    {
        return [
            'type'       => 'object',
            'properties' => [
                'name'      => ['type' => 'string', 'description' => 'Campaign name, max 160 chars'],
                'objective' => [
                    'type' => 'string',
                    'enum' => ['OUTCOME_TRAFFIC', 'OUTCOME_ENGAGEMENT', 'OUTCOME_AWARENESS', 'OUTCOME_LEADS', 'OUTCOME_SALES', 'OUTCOME_APP_PROMOTION'],
                ],
                'daily_budget' => ['type' => 'number', 'description' => 'Daily budget in major currency units (e.g. dollars)'],
                'countries'    => [
                    'type'        => 'array',
                    'items'       => ['type' => 'string', 'description' => 'ISO-3166 alpha-2 country code'],
                    'description' => 'Target countries',
                ],
                'age_min' => ['type' => 'integer', 'description' => '18-65'],
                'age_max' => ['type' => 'integer', 'description' => '18-65, >= age_min'],
                'genders' => [
                    'type'        => 'array',
                    'items'       => ['type' => 'integer', 'enum' => [1, 2]],
                    'description' => '1 = male, 2 = female, empty array = all genders',
                ],
                'publisher_platforms' => [
                    'type'  => 'array',
                    'items' => ['type' => 'string', 'enum' => ['facebook', 'instagram', 'threads']],
                ],
                'headline'  => ['type' => 'string', 'description' => 'Ad headline, max 40 chars'],
                'message'   => ['type' => 'string', 'description' => 'Primary text of the ad'],
                'link'      => ['type' => 'string', 'description' => 'Destination URL, empty string if unknown'],
                'rationale' => ['type' => 'string', 'description' => '1-2 sentences explaining the choices, shown to the user'],
            ],
            'required' => [
                'name', 'objective', 'daily_budget', 'countries', 'age_min', 'age_max',
                'genders', 'publisher_platforms', 'headline', 'message', 'link', 'rationale',
            ],
            'additionalProperties' => false,
        ];
    }
}

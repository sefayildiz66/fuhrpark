import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const uberCookie = Deno.env.get("UBER_COOKIE");
    if (!uberCookie) {
      return new Response(JSON.stringify({ error: "UBER_COOKIE tanimli degil" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const response = await fetch(
      "https://fleethub.uber.com/api/GetDriverLiveLocation?localeCode=de-DE",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cookie": uberCookie,
          "x-csrf-token": "x",
          "Origin": "https://fleethub.uber.com",
          "Referer": "https://fleethub.uber.com/orgs/aca40a0e-89b9-4aef-b027-bf5f28045a0e/home",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          orgId: { uuid: { value: "aca40a0e-89b9-4aef-b027-bf5f28045a0e" } },
          driverIds: [],
          responseSelector: {
            includeStats: true,
          },
          searchFields: [],
          searchText: "",
        }),
      }
    );

    const data = await response.json();

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

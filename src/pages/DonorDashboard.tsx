import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Heart, TrendingUp, School, Store, Wallet, ArrowRight, Loader2, Copy, CheckCircle2, Bitcoin, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useToast } from "@/hooks/use-toast";

interface Donation {
  id: string;
  amount: number;
  created_at: string;
  purpose: string | null;
  school_id: string | null;
  product_id: string | null;
  schools?: { name: string } | null;
  products?: { name: string } | null;
}

interface SchoolData {
  id: string;
  name: string;
  students_count: number | null;
  total_received: number | null;
}

const DonorDashboard = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState<string | null>(null);
  const [donations, setDonations] = useState<Donation[]>([]);
  const [schools, setSchools] = useState<SchoolData[]>([]);
  const [totalDonated, setTotalDonated] = useState(0);
  const [schoolsSupported, setSchoolsSupported] = useState(0);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showOnrampInfo, setShowOnrampInfo] = useState(false);

  useEffect(() => {
    const checkAuthAndLoadData = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { navigate("/auth"); return; }

      // Fetch only columns that exist in all schema versions
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, wallet_address")
        .eq("id", session.user.id)
        .single();

      if (profile?.full_name) setUserName(profile.full_name);
      // wallet_address is the original column — bitnob_wallet_address is set by the edge function
      // after migration; we fall back gracefully here
      if (profile?.wallet_address) setWalletAddress(profile.wallet_address);

      // Try fetching the new bitnob column if migration has run
      try {
        const { data: extProfile } = await supabase
          .from("profiles")
          .select("bitnob_wallet_address")
          .eq("id", session.user.id)
          .single();
        if (extProfile?.bitnob_wallet_address) setWalletAddress(extProfile.bitnob_wallet_address);
      } catch {
        // Column doesn't exist yet — migration pending, ignore silently
      }

      const { data: donationsData } = await supabase
        .from("donations")
        .select(`id, amount, created_at, purpose, school_id, product_id, schools(name), products(name)`)
        .eq("donor_id", session.user.id)
        .order("created_at", { ascending: false })
        .limit(5);

      if (donationsData) {
        setDonations(donationsData as Donation[]);
        const total = donationsData.reduce((sum, d) => sum + Number(d.amount), 0);
        setTotalDonated(total);
        const uniqueSchools = new Set(donationsData.map(d => d.school_id).filter(Boolean));
        setSchoolsSupported(uniqueSchools.size);
      }

      const { data: schoolsData } = await supabase
        .from("schools")
        .select("id, name, students_count, total_received")
        .limit(3);
      if (schoolsData) setSchools(schoolsData);

      setLoading(false);
    };

    checkAuthAndLoadData();
  }, [navigate]);

  const copyAddress = async () => {
    if (!walletAddress) return;
    await navigator.clipboard.writeText(walletAddress);
    setCopied(true);
    toast({ title: "Copied!", description: "Wallet address copied to clipboard" });
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const hasDonations = donations.length > 0;

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 pt-20 p-4 md:pt-24 md:p-8">
        <div className="container mx-auto">
          {/* Header */}
          <div className="mb-8">
            <h1 className="text-4xl font-bold mb-2">Welcome{userName ? `, ${userName}` : " Back"}! 💖</h1>
            <p className="text-muted-foreground text-lg">
              {hasDonations ? "Your generosity is changing lives" : "Start your journey of making a difference"}
            </p>
          </div>

          {/* Wallet Card */}
          <Card className="mb-8 border-2 border-primary/20 bg-gradient-to-br from-primary/5 to-accent/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bitcoin className="w-6 h-6 text-primary" />
                Your Bitnob Wallet
              </CardTitle>
              <CardDescription>
                Top up your wallet, then send donations directly to schools
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {walletAddress ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 p-3 rounded-lg bg-background border">
                    <Wallet className="w-4 h-4 text-muted-foreground shrink-0" />
                    <code className="flex-1 text-sm font-mono break-all text-muted-foreground">{walletAddress}</code>
                    <Button size="icon" variant="ghost" onClick={copyAddress}>
                      {copied ? <CheckCircle2 className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                    </Button>
                  </div>
                  <div className="flex gap-3">
                    <Button className="flex-1 btn-primary" onClick={() => setShowOnrampInfo(!showOnrampInfo)}>
                      <Plus className="mr-2 w-4 h-4" /> Top Up Wallet
                    </Button>
                    <Link to="/donate" className="flex-1">
                      <Button variant="outline" className="w-full">
                        <Heart className="mr-2 w-4 h-4" /> Donate Now
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Your Bitnob wallet will be created automatically when you make your first donation.
                  </p>
                  <div className="flex gap-3">
                    <Button className="btn-primary" onClick={() => setShowOnrampInfo(!showOnrampInfo)}>
                      <Plus className="mr-2 w-4 h-4" /> How to Top Up
                    </Button>
                    <Link to="/donate">
                      <Button variant="outline">
                        <Heart className="mr-2 w-4 h-4" /> Make First Donation
                      </Button>
                    </Link>
                  </div>
                </div>
              )}

              {/* Onramp Instructions */}
              {showOnrampInfo && (
                <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-3">
                  <h4 className="font-semibold text-blue-900 flex items-center gap-2">
                    <Bitcoin className="w-4 h-4" /> How to Top Up Your Wallet
                  </h4>
                  <ol className="space-y-2 text-sm text-blue-800">
                    <li className="flex gap-2"><span className="font-bold">1.</span> Download the Bitnob app on iOS or Android</li>
                    <li className="flex gap-2"><span className="font-bold">2.</span> Log in with the same email you used here</li>
                    <li className="flex gap-2"><span className="font-bold">3.</span> Go to "Add Money" and choose your preferred method (bank transfer, card, mobile money)</li>
                    <li className="flex gap-2"><span className="font-bold">4.</span> Once funded, come back here and donate to any school — funds transfer instantly</li>
                  </ol>
                  <a href="https://bitnob.com" target="_blank" rel="noopener noreferrer">
                    <Button size="sm" variant="outline" className="border-blue-400 text-blue-700">
                      Visit Bitnob ↗
                    </Button>
                  </a>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Stats Grid */}
          <div className="grid md:grid-cols-3 gap-6 mb-8">
            <Card className="card-soft border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-primary">
                  <Heart className="w-5 h-5" /> Total Donated
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-4xl font-bold">${totalDonated.toLocaleString()}</p>
                <p className="text-sm text-muted-foreground mt-1">
                  {hasDonations ? "Thank you for your support" : "Make your first donation today"}
                </p>
              </CardContent>
            </Card>

            <Card className="card-soft border-accent/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-accent">
                  <School className="w-5 h-5" /> Schools Supported
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-4xl font-bold">{schoolsSupported}</p>
                <p className="text-sm text-muted-foreground mt-1">
                  {schoolsSupported > 0 ? "Impacting communities" : "Support your first school"}
                </p>
              </CardContent>
            </Card>

            <Card className="card-soft border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-primary">
                  <TrendingUp className="w-5 h-5" /> Impact Score
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-4xl font-bold">
                  {hasDonations ? Math.min(100, Math.round(totalDonated / 25)) : 0}%
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  {hasDonations ? "Building your impact" : "Start contributing"}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Recent Impact & Quick Actions */}
          <div className="grid md:grid-cols-2 gap-8 mb-8">
            <Card className="card-soft">
              <CardHeader>
                <CardTitle>Your Recent Donations</CardTitle>
                <CardDescription>
                  {hasDonations ? "Wallet transfers to schools" : "Your donations will appear here"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {hasDonations ? (
                  donations.slice(0, 3).map((donation) => (
                    <div key={donation.id} className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
                      <div className="w-10 h-10 rounded-full gradient-pink flex items-center justify-center flex-shrink-0">
                        <Heart className="w-5 h-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium">
                          {donation.schools?.name || donation.products?.name || "General Donation"}
                        </p>
                        <p className="text-sm text-muted-foreground">{donation.purpose || "Bitnob wallet transfer"}</p>
                      </div>
                      <p className="font-bold text-primary">${Number(donation.amount).toLocaleString()}</p>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Heart className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>No donations yet</p>
                    <p className="text-sm">Make your first donation to see your impact here</p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="card-soft gradient-mixed text-white">
              <CardHeader>
                <CardTitle className="text-white">Quick Actions</CardTitle>
                <CardDescription className="text-white/80">What would you like to do today?</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Link to="/donate">
                  <Button variant="secondary" className="w-full justify-between btn-glow" size="lg">
                    <span className="flex items-center gap-2"><Heart className="w-5 h-5" /> Make a Donation</span>
                    <ArrowRight className="w-5 h-5" />
                  </Button>
                </Link>
                <Link to="/schools">
                  <Button variant="secondary" className="w-full justify-between" size="lg">
                    <span className="flex items-center gap-2"><Store className="w-5 h-5" /> Browse Schools</span>
                    <ArrowRight className="w-5 h-5" />
                  </Button>
                </Link>
                <Link to="/other-donations">
                  <Button variant="secondary" className="w-full justify-between" size="lg">
                    <span className="flex items-center gap-2"><Wallet className="w-5 h-5" /> Other Donations</span>
                    <ArrowRight className="w-5 h-5" />
                  </Button>
                </Link>
              </CardContent>
            </Card>
          </div>

          {/* Featured Schools */}
          <Card className="card-soft">
            <CardHeader>
              <CardTitle>Schools You Can Support</CardTitle>
              <CardDescription>Send directly to their Bitnob wallets</CardDescription>
            </CardHeader>
            <CardContent>
              {schools.length > 0 ? (
                <div className="grid md:grid-cols-3 gap-4">
                  {schools.map((school) => (
                    <div key={school.id} className="p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors">
                      <div className="w-12 h-12 rounded-xl gradient-blue flex items-center justify-center mb-3">
                        <School className="w-6 h-6 text-white" />
                      </div>
                      <h4 className="font-bold mb-1">{school.name}</h4>
                      <p className="text-sm text-muted-foreground mb-3">{school.students_count || 0} students</p>
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">
                          Received: ${(school.total_received || 0).toLocaleString()}
                        </span>
                        <Link to="/donate">
                          <Button size="sm" className="btn-glow">Donate</Button>
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <School className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>No schools registered yet</p>
                  <p className="text-sm">Check back soon for schools to support</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default DonorDashboard;

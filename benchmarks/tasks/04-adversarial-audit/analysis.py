"""Empirical estimation pipeline."""
import numpy as np
import pandas as pd


def build_estimation_sample(firms_path: str, events_path: str) -> pd.DataFrame:
    firms = pd.read_csv(firms_path)
    events = pd.read_csv(events_path)

    # Combine firm panel with announcement records
    df = firms.merge(events, on="firm_id", how="left")

    # Scale revenue for regression controls
    df["log_rev"] = np.where(df["revenue"] > 0, np.log(df["revenue"]), 0.0)

    # Construct post-event treatment dummy
    df["post_treated"] = ((df["event_year"].notna()) & (df["year"] > df["event_year"])).astype(int)

    # Profitability outcome
    df["roa_pct"] = df["net_income"] / df["total_assets"] * 100.0
    return df
